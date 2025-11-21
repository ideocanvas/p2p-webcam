
"use client";

import Peer, { DataConnection } from "peerjs";
import { ICE_SERVERS } from "@/lib/connection-strategies";
import { LogEntry } from "@/components/connection-logger";

export type ConnectionState =
  | "waiting"
  | "connecting"
  | "verifying"
  | "connected"
  | "transferring"
  | "disconnected";

export interface VideoStream {
  id: string;
  status: "pending" | "streaming" | "completed" | "error";
  error?: string;
}

interface PeerManagerCallbacks {
  onConnectionStateChange: (state: ConnectionState) => void;
  onVideoReceived?: (stream: MediaStream) => void;
  onLog?: (log: LogEntry) => void;
}

const CHUNK_SIZE = 8192; // 8KB chunks
const SESSION_TIMEOUT = 15 * 60 * 1000; // 15 minutes

class PeerManager {
  private static instance: PeerManager;
  private peer: Peer;
  private connection: DataConnection | null = null;
  private sessionId: string = '';
  private role: 'sender' | 'receiver' = 'sender';
  private callbacks: PeerManagerCallbacks[] = [];
  private peerId: string | null = null;

  // State management
  private connectionState: ConnectionState = "waiting";
  private videoStreams: VideoStream[] = [];
  private error: string | null = null;
  private verificationCode: string | null = null;
  private isVerified: boolean = false;
  private localStream: MediaStream | null = null;
  private remoteStream: MediaStream | null = null;
  private peerConnection: RTCPeerConnection | null = null;

  // Refs for cleanup
  private timeoutRef: NodeJS.Timeout | null = null;
  private verificationTimeoutRef: NodeJS.Timeout | null = null;

  static getInstance(): PeerManager {
    if (!PeerManager.instance) {
      PeerManager.instance = new PeerManager();
    }
    return PeerManager.instance;
  }

  private constructor() {
    // Create global Peer instance once
    this.peer = new Peer({
      debug: 1,
      config: { iceServers: ICE_SERVERS },
      host: "0.peerjs.com",
      port: 443,
      secure: true,
      path: "/",
    });

    this.peer.on('open', (id) => {
      console.log('Global Peer instance ready with ID:', id);
      this.peerId = id;
    });

    this.peer.on('error', (err) => {
      console.error('Global Peer error:', err);
    });
  }

  subscribe(callbacks: PeerManagerCallbacks): () => void {
    this.callbacks.push(callbacks);

    // Immediately notify of current state
    callbacks.onConnectionStateChange(this.connectionState);

    return () => {
      this.callbacks = this.callbacks.filter(cb => cb !== callbacks);
    };
  }

  private setConnectionState(state: ConnectionState) {
    this.connectionState = state;
    this.callbacks.forEach(cb => cb.onConnectionStateChange(state));
  }

  private log(level: LogEntry["level"], message: string, details?: string) {
    const entry: LogEntry = {
      timestamp: new Date(),
      level,
      message,
      details,
    };

    this.callbacks.forEach(cb => cb.onLog?.(entry));
    console.log(`[${level.toUpperCase()}] ${message}`, details || "");
  }

  private resetTimeout() {
    if (this.timeoutRef) {
      clearTimeout(this.timeoutRef);
    }

    this.timeoutRef = setTimeout(() => {
      if (this.connectionState !== "transferring") {
        this.log("warning", "Session timed out after 15 minutes");
        this.error = "Session timed out";
        this.setConnectionState("disconnected");
        this.cleanup();
      }
    }, SESSION_TIMEOUT);
  }

  private cleanup() {
    if (this.timeoutRef) clearTimeout(this.timeoutRef);

    if (this.connection) {
      this.connection.close();
      this.connection = null;
    }

    // Don't destroy the global peer instance, just close the connection
  }

  private generateVerificationCode(): string {
    return Math.floor(100000 + Math.random() * 900000).toString();
  }

  private setupPeerJSConnection(conn: DataConnection) {
    this.connection = conn;

    if (conn.open) {
      this.handlePeerJSConnectionOpen(conn);
    } else {
      conn.on("open", () => {
        this.handlePeerJSConnectionOpen(conn);
      });
    }

    conn.on("data", (data: unknown) => {
      this.resetTimeout();

      // Handle binary data from PeerJS
      if (data instanceof ArrayBuffer || data instanceof Uint8Array) {
        try {
          const uint8Array = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
          const text = new TextDecoder().decode(uint8Array);
          const jsonData = JSON.parse(text);
          this.handleIncomingData(jsonData);
        } catch (err) {
          this.log("error", "Failed to parse binary data", String(err));
        }
      } else {
        this.handleIncomingData(data);
      }
    });

    conn.on("close", () => {
      this.log("info", "Connection closed");
      this.setConnectionState("disconnected");
    });

    conn.on("error", (err) => {
      this.log("error", "Connection error", String(err));
    });
  }

  private handlePeerJSConnectionOpen(conn: DataConnection) {
    this.log("success", "Data channel open");

    if (this.role === "sender") {
      // Generate and send verification code
      const code = this.generateVerificationCode();
      this.verificationCode = code;
      this.setConnectionState("verifying");
      this.log("info", "Verification code generated", `Code: ${code}`);

      // Send verification request as binary data
      const message = {
        type: "verification-request",
        verificationCode: code,
      };
      const jsonString = JSON.stringify(message);
      const binaryData = new TextEncoder().encode(jsonString);
      conn.send(binaryData);
    } else {
      // Receiver waits for verification request
      this.setConnectionState("verifying");
      this.log("info", "Waiting for verification code");
    }

    this.error = null;
    this.resetTimeout();
  }

  private handleIncomingData(data: unknown) {
    if (typeof data !== "object" || data === null) return;

    const dataObj = data as Record<string, unknown>;

    if (dataObj.type === "verification-request") {
      // Receiver receives verification code from sender
      if (this.role === "receiver") {
        this.verificationCode = dataObj.verificationCode as string;
        this.log(
          "info",
          "Verification code received",
          `Waiting for user to confirm`
        );
      }
    } else if (dataObj.type === "verification-response") {
      // Sender receives verification response from receiver
      if (this.role === "sender") {
        const enteredCode = dataObj.verificationCode as string;
        this.log(
          "info",
          "Received verification response",
          `Entered code: ${enteredCode}, Expected: ${this.verificationCode}`
        );
        if (enteredCode === this.verificationCode) {
          this.isVerified = true;
          this.setConnectionState("connected");
          this.log("success", "Receiver verified the connection");

          // Send success confirmation
          const message = { type: "verification-success" };
          if (this.connection && this.connection.open) {
            try {
              this.connection.send(message);
              this.log("success", "Sent verification success to receiver");
            } catch (err) {
              this.log("error", "Failed to send verification success", String(err));
            }
          }
        } else {
          this.log(
            "error",
            "Receiver entered incorrect code",
            `Expected: ${this.verificationCode}, Got: ${enteredCode}`
          );
          this.error = "Receiver verification failed - incorrect code";

          // Send verification failure message
          const message = { type: "verification-failed" };
          if (this.connection && this.connection.open) {
            this.connection.send(message);
            this.log("info", "Sent verification failure to receiver");
          }
        }
      }
    } else if (dataObj.type === "verification-success") {
      // Receiver gets confirmation from sender
      if (this.role === "receiver") {
        this.isVerified = true;
        this.setConnectionState("connected");
        this.log("success", "Verification successful");
        // Clear any pending verification timeout
        if (this.verificationTimeoutRef) clearTimeout(this.verificationTimeoutRef);
      }
    } else if (dataObj.type === "verification-failed") {
      // Receiver gets failure notification from sender
      if (this.role === "receiver") {
        this.log("error", "Verification failed - incorrect code entered");
        this.error = "Verification failed - please check the code and try again";
        this.setConnectionState("verifying"); // Stay in verifying state to allow retry
      }
    } else if (dataObj.type === "video-offer") {
      // Handle WebRTC video offer
      if (this.role !== "receiver") return;
      this.handleVideoOffer(dataObj as any);
    } else if (dataObj.type === "video-answer") {
      // Handle WebRTC video answer
      if (this.role !== "sender") return;
      this.handleVideoAnswer(dataObj as any);
    } else if (dataObj.type === "ice-candidate") {
      // Handle ICE candidates
      this.handleIceCandidate(dataObj as any);
    }
  }

  async connect(role: 'sender' | 'receiver', sessionId?: string): Promise<string> {
    this.role = role;
    this.cleanup(); // Clean up any existing connections

    return new Promise((resolve, reject) => {
      try {
        this.setConnectionState("connecting");
        this.log("info", "Starting PeerJS connection");

        // Use the global peer instance
        const peer = this.peer;

        // Set connection timeout
        const connectionTimeoutRef = setTimeout(() => {
          this.log("warning", "PeerJS connection timed out after 15s");
          this.error = "Connection timeout";
          this.setConnectionState("disconnected");
          reject(new Error("Connection timeout"));
        }, 15000);

        // Check if peer is already open
        if (this.peerId) {
          this.log("success", `PeerJS peer already open: ${this.peerId}`);
          this.resetTimeout();
          this.sessionId = this.peerId; // Use peer ID as session ID

          // If sender, connect to receiver using the sessionId (which is receiver's peer ID)
          if (role === "sender" && sessionId) {
            setTimeout(() => {
              this.log("info", "Attempting to connect to receiver...");
              const conn = peer.connect(sessionId, {
                reliable: true,
                serialization: "binary",
              });

              const connectTimeout = setTimeout(() => {
                this.log("warning", "Connection attempt timed out");
                conn.close();
                this.error = "Connection timeout";
                this.setConnectionState("disconnected");
                reject(new Error("Connection timeout"));
              }, 8000);

              conn.on("open", () => {
                this.log("success", "Data connection established");
                clearTimeout(connectTimeout);
                this.setupPeerJSConnection(conn);
                resolve(this.peerId!);
              });

              conn.on("error", (err) => {
                this.log("error", "Connection error", String(err));
                clearTimeout(connectTimeout);
                this.error = "Connection failed";
                this.setConnectionState("disconnected");
                reject(err);
              });
            }, 1000);
          } else {
            // Receiver is ready and waiting for connection
            this.log("info", "Receiver ready, waiting for sender connection");
            resolve(this.peerId!);
          }
        } else {
          // Wait for peer to open
          const openHandler = (id: string) => {
            this.log("success", `PeerJS peer open: ${id}`);
            this.peerId = id;
            this.sessionId = id; // Use peer ID as session ID
            clearTimeout(connectionTimeoutRef);
            this.resetTimeout();

            // If sender, connect to receiver using the sessionId (which is receiver's peer ID)
            if (role === "sender" && sessionId) {
              setTimeout(() => {
                this.log("info", "Attempting to connect to receiver...");
                const conn = peer.connect(sessionId, {
                  reliable: true,
                  serialization: "binary",
                });

                const connectTimeout = setTimeout(() => {
                  this.log("warning", "Connection attempt timed out");
                  conn.close();
                  this.error = "Connection timeout";
                  this.setConnectionState("disconnected");
                  reject(new Error("Connection timeout"));
                }, 8000);

                conn.on("open", () => {
                  this.log("success", "Data connection established");
                  clearTimeout(connectTimeout);
                  this.setupPeerJSConnection(conn);
                  resolve(id);
                });

                conn.on("error", (err) => {
                  this.log("error", "Connection error", String(err));
                  clearTimeout(connectTimeout);
                  this.error = "Connection failed";
                  this.setConnectionState("disconnected");
                  reject(err);
                });
              }, 1000);
            } else {
              // Receiver is ready and waiting for connection
              this.log("info", "Receiver ready, waiting for sender connection");
              resolve(id);
            }
          };

          peer.once("open", openHandler);
        }

        // Set up receiver connection handler
        if (role === "receiver") {
          const connectionHandler = (conn: DataConnection) => {
            this.log("success", "Sender connected via PeerJS");
            clearTimeout(connectionTimeoutRef);
            this.setupPeerJSConnection(conn);
            resolve(this.peerId!);
          };

          peer.on("connection", connectionHandler);
        }
      } catch (err) {
        this.log("error", "PeerJS failed", String(err));
        this.error = "Failed to initialize connection";
        this.setConnectionState("disconnected");
        reject(err);
      }
    });
  }

  async startVideoStream(): Promise<void> {
    if (this.connectionState !== "connected") {
      this.error = "No active connection. Please verify the connection first.";
      return;
    }

    if (!this.isVerified) {
      this.error = "Connection not verified yet";
      return;
    }

    try {
      this.setConnectionState("transferring");
      this.log("info", "Starting video stream");

      // Close existing peer connection if any
      if (this.peerConnection) {
        this.peerConnection.close();
      }

      // Get user media
      this.localStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          facingMode: "user"
        },
        audio: false
      });

      // Create peer connection for video
      this.peerConnection = new RTCPeerConnection({
        iceServers: ICE_SERVERS
      });

      // Add local stream to peer connection
      this.localStream.getTracks().forEach(track => {
        this.peerConnection!.addTrack(track, this.localStream!);
      });

      // Handle ICE candidates
      this.peerConnection.onicecandidate = (event) => {
        if (event.candidate && this.connection) {
          const message = {
            type: "ice-candidate",
            candidate: event.candidate
          };
          // Send as binary data to ensure proper transmission
          const jsonString = JSON.stringify(message);
          const binaryData = new TextEncoder().encode(jsonString);
          this.connection.send(binaryData);
        }
      };

      // Create and send offer
      this.log("info", "Creating offer");
      const offer = await this.peerConnection.createOffer();
      this.log("info", "Setting local description");
      await this.peerConnection.setLocalDescription(offer);

      const offerMessage = {
        type: "video-offer",
        offer: offer
      };

      // Send as binary data to ensure proper transmission
      const offerJsonString = JSON.stringify(offerMessage);
      const offerBinaryData = new TextEncoder().encode(offerJsonString);
      if (this.connection) {
        this.connection.send(offerBinaryData);
        this.log("info", "Sent video offer");
      }

      // Add video stream to tracking
      this.videoStreams = [
        ...this.videoStreams,
        {
          id: "main-stream",
          status: "streaming"
        }
      ];

      this.log("success", "Video stream started");
    } catch (err) {
      this.log("error", "Failed to start video stream", String(err));
      this.error = "Failed to start camera";

      // Mark stream as error
      this.videoStreams = this.videoStreams.map((stream) =>
        stream.id === "main-stream"
          ? { ...stream, status: "error", error: String(err) }
          : stream
      );
    }
  }

  private async handleVideoOffer(data: { offer: RTCSessionDescriptionInit }) {
    try {
      this.log("info", "Received video offer");

      // Check if we already have a peer connection with remote description set
      if (this.peerConnection && this.peerConnection.remoteDescription) {
        this.log("warning", "Already have remote description, ignoring duplicate offer");
        return;
      }

      // Close existing peer connection if any
      if (this.peerConnection) {
        this.peerConnection.close();
      }

      // Create peer connection for receiving video
      this.peerConnection = new RTCPeerConnection({
        iceServers: ICE_SERVERS
      });

      // Handle remote stream
      this.peerConnection.ontrack = (event) => {
        this.log("info", "Received remote track");
        this.remoteStream = event.streams[0];
        this.callbacks.forEach(cb => cb.onVideoReceived?.(this.remoteStream!));
        this.log("success", "Video stream received and callback triggered");
      };

      // Handle ICE candidates
      this.peerConnection.onicecandidate = (event) => {
        if (event.candidate && this.connection) {
          const message = {
            type: "ice-candidate",
            candidate: event.candidate
          };
          // Send as binary data to ensure proper transmission
          const jsonString = JSON.stringify(message);
          const binaryData = new TextEncoder().encode(jsonString);
          this.connection.send(binaryData);
        }
      };

      // Set remote description and create answer
      this.log("info", "Setting remote description");
      await this.peerConnection.setRemoteDescription(new RTCSessionDescription(data.offer));
      
      this.log("info", "Creating answer");
      const answer = await this.peerConnection.createAnswer();
      this.log("info", "Setting local description");
      await this.peerConnection.setLocalDescription(answer);

      const answerMessage = {
        type: "video-answer",
        answer: answer
      };

      if (this.connection) {
        // Send as binary data to ensure proper transmission
        const jsonString = JSON.stringify(answerMessage);
        const binaryData = new TextEncoder().encode(jsonString);
        this.connection.send(binaryData);
        this.log("info", "Sent video answer");
      }
    } catch (err) {
      this.log("error", "Failed to handle video offer", String(err));
    }
  }

  private async handleVideoAnswer(data: { answer: RTCSessionDescriptionInit }) {
    try {
      this.log("info", "Received video answer, setting remote description");
      if (this.peerConnection) {
        const connectionState = this.peerConnection.signalingState;
        this.log("info", `Current signaling state: ${connectionState}`);
        
        if (connectionState === "stable") {
          this.log("warning", "Peer connection already in stable state, ignoring answer");
          return;
        }
        
        await this.peerConnection.setRemoteDescription(new RTCSessionDescription(data.answer));
        this.log("info", "Remote description set successfully");
      }
    } catch (err) {
      this.log("error", "Failed to handle video answer", String(err));
    }
  }

  private async handleIceCandidate(data: { candidate: RTCIceCandidateInit }) {
    try {
      if (this.peerConnection && data.candidate) {
        await this.peerConnection.addIceCandidate(new RTCIceCandidate(data.candidate));
        this.log("info", "Added ICE candidate");
      }
    } catch (err) {
      this.log("error", "Failed to handle ICE candidate", String(err));
    }
  }

  submitVerificationCode(enteredCode: string): boolean {
    if (this.role !== "receiver") {
      this.log("error", "Only receiver can submit verification code");
      return false;
    }

    if (!enteredCode || enteredCode.length !== 6) {
      this.log(
        "error",
        "Invalid verification code format",
        "Code must be 6 digits"
      );
      this.error = "Please enter a valid 6-digit code";
      return false;
    }

    // Send verification response to sender
    const message = {
      type: "verification-response",
      verificationCode: enteredCode,
    };

    if (this.connection) {
      this.connection.send(message);
      this.log(
        "info",
        "Verification code submitted via PeerJS",
        "Waiting for confirmation"
      );
      this.error = null; // Clear any previous errors

    }

    return true;
  }

  disconnect(): void {
    this.cleanup();
    this.setConnectionState("disconnected");
  }

  getState() {
    return {
      connectionState: this.connectionState,
      videoStreams: [...this.videoStreams],
      error: this.error,
      verificationCode: this.verificationCode,
      isVerified: this.isVerified,
      peerId: this.peerId,
      localStream: this.localStream,
      remoteStream: this.remoteStream,
    };
  }

  stopVideoStream(): void {
    if (this.localStream) {
      this.localStream.getTracks().forEach(track => track.stop());
      this.localStream = null;
    }

    if (this.peerConnection) {
      this.peerConnection.close();
      this.peerConnection = null;
    }

    this.remoteStream = null;
    this.videoStreams = [];
    this.setConnectionState("connected");
    this.log("info", "Video stream stopped");
  }
}

export default PeerManager;