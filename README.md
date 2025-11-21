# P2P Webcam

A peer-to-peer webcam sharing application built with Next.js and WebRTC, allowing users to share their webcam feed directly with others without requiring a central server for video streaming.

## Features

- **Direct P2P Connection**: Share webcam feeds directly between browsers using WebRTC
- **Real-time Video Streaming**: Low-latency video transmission between peers
- **QR Code Connection**: Easy connection setup using QR codes
- **Multi-language Support**: Available in English and Chinese
- **Dark/Light Theme**: Toggle between themes for comfortable viewing
- **Connection Status Monitoring**: Real-time connection status and logging
- **Cloudflare Deployment**: Optimized for deployment on Cloudflare Workers

## Tech Stack

- **Frontend**: Next.js 15, React 19, TypeScript
- **P2P Communication**: WebRTC, PeerJS
- **Styling**: Tailwind CSS
- **Deployment**: Cloudflare Pages/Workers
- **UI Components**: Radix UI

## Getting Started

### Prerequisites

- Node.js 18+ 
- pnpm package manager

### Installation

1. Clone the repository:
```bash
git clone git@github-ideocanvas:p2p-webcam.git
cd p2p-webcam
```

2. Install dependencies:
```bash
pnpm install
```

3. Set up environment variables:
```bash
cp .env.example .env.local
```

4. Start the development server:
```bash
./scripts/dev.sh
```

### Development Scripts

- `./scripts/dev.sh` - Start the development server
- `./scripts/eslint.sh` - Run ESLint checks
- `./scripts/prisma.sh` - Run Prisma commands (if applicable)

## Usage

1. Open the application in your browser
2. Allow camera access when prompted
3. Click "Share" to start sharing your webcam
4. Scan the QR code or share the link with another user
5. The other user can join by scanning the code or visiting the link

## Project Structure

```
app/
├── [lang]/           # Internationalized routes
│   ├── send/         # Webcam sharing page
│   └── receive/      # Video receiving page
├── api/              # API routes for signaling
└── globals.css       # Global styles

components/
├── ui/               # Reusable UI components
└── ...               # Feature-specific components

hooks/                # Custom React hooks
lib/                  # Utility libraries
services/             # Service layer for WebRTC
locales/              # Translation files
```

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Run tests with `./scripts/eslint.sh`
5. Submit a pull request

## License

MIT License - see LICENSE file for details

## Support

If you encounter any issues or have questions, please open an issue on the GitHub repository.