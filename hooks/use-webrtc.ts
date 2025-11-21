"use client";

import { useState, useEffect, useCallback } from "react";
import PeerManager, { ConnectionState } from "@/services/peer-manager";
import { LogEntry } from "@/components/connection-logger";


interface VideoStream {
  id: string;
  status: "pending" | "streaming" | "completed" | "error";
  error?: string;
}

interface UseWebRTCProps {
  role: "sender" | "receiver";
  sessionId: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onVideoReceived?: (stream: any) => void;
  onLog?: (log: LogEntry) => void;
}

export function useWebRTC({
  role,
  sessionId,
  onVideoReceived,
  onLog,
}: UseWebRTCProps) {
  const [connectionState, setConnectionState] = useState<ConnectionState>("waiting");
  const [videoStreams, setVideoStreams] = useState<VideoStream[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [verificationCode, setVerificationCode] = useState<string | null>(null);
  const [isVerified, setIsVerified] = useState(false);

  const log = useCallback(
    (level: LogEntry["level"], message: string, details?: string) => {
      const entry: LogEntry = {
        timestamp: new Date(),
        level,
        message,
        details,
      };
      onLog?.(entry);
      console.log(`[${level.toUpperCase()}] ${message}`, details || "");
    },
    [onLog]
  );

  useEffect(() => {
    const peerManager = PeerManager.getInstance();

    const unsubscribe = peerManager.subscribe({
      onConnectionStateChange: (state: string) => {
        setConnectionState(state as ConnectionState);
        
        // Update other state from peer manager
        const managerState = peerManager.getState();
        setVideoStreams(managerState.videoStreams);
        setError(managerState.error);
        setVerificationCode(managerState.verificationCode);
        setIsVerified(managerState.isVerified);
      },
      onVideoReceived,
      onLog,
    });

    // Initialize connection
    peerManager.connect(role, sessionId).then((peerId) => {
      log("success", `Connected with peer ID: ${peerId}`);
    }).catch((err: Error) => {
      log("error", "Failed to connect", String(err));
    });

    return () => {
      unsubscribe();
      // Don't disconnect here to allow reconnection
    };
  }, [role, sessionId, onVideoReceived, onLog, log]);

  const startVideoStream = useCallback(async () => {
    const peerManager = PeerManager.getInstance();
    await peerManager.startVideoStream();
  }, []);

  const stopVideoStream = useCallback(() => {
    const peerManager = PeerManager.getInstance();
    peerManager.stopVideoStream();
  }, []);

  const submitVerificationCode = useCallback((enteredCode: string) => {
    const peerManager = PeerManager.getInstance();
    return peerManager.submitVerificationCode(enteredCode);
  }, []);

  const disconnect = useCallback(() => {
    const peerManager = PeerManager.getInstance();
    peerManager.disconnect();
  }, []);

  return {
    connectionState,
    videoStreams,
    error,
    startVideoStream,
    stopVideoStream,
    verificationCode,
    isVerified,
    submitVerificationCode,
    disconnect,
  };
}
