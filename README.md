# FluxDrop ⚡

FluxDrop is a fast, clean, and intentional desktop downloader for YouTube, built with Electron and powered by `yt-dlp`. It provides a premium, frameless experience with glassmorphism aesthetics and advanced quality control.

![FluxDrop UI Concept](https://images.unsplash.com/photo-1614850523296-d8c1af93d400?auto=format&fit=crop&q=80&w=1200)

## ✨ Features

- **🚀 Fast Downloads**: Leverages the power of `yt-dlp` for high-speed content retrieval.
- **💎 Premium UI**: A modern, dark-themed frameless interface with smooth animations and interactive elements.
- **🖥️ 4K & QHD Support**: Download videos in stunning 4K Ultra HD (2160p) and 1440p (2K) resolutions.
- **🎵 MP3 Extraction**: Quickly convert any video to high-quality audio with a single click.
- **📊 Live Progress Dashboard**: Track completion percentage, download speed, and estimated time (ETA) in real-time.
- **🔍 Smart Preview**: Automatically fetches video metadata, thumbnails, and uploader info before you download.
- **📜 Vertical Scrollability**: Optimized layout that handles multiple quality choices and information seamlessly on any screen size.

## 🛠️ Tech Stack

- **Framework**: [Electron](https://www.electronjs.org/)
- **Frontend**: TypeScript, HTML5, Vanilla CSS
- **Engine**: [yt-dlp](https://github.com/yt-dlp/yt-dlp)
- **Icons**: Lucide Icons
- **Typography**: Inter (System Sans)

## 🗺️ Roadmap (Coming Soon)

We are constantly evolving to provide the best download experience. Here is what's next:

- **📦 Bulk Playlist Downloads**: Paste a link to a YouTube playlist and download all videos or audio tracks in one go.
- **🎧 YouTube Music Integration**: Dedicated support for downloading tracks and albums directly from YouTube Music.
- **🌓 Light/Dark Mode Toggle**: Personalized theme selection.
- **History Tab**: Keep track of your previous downloads and open files directly from the app.

## 🚀 Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) (Latest LTS)
- [yt-dlp](https://github.com/yt-dlp/yt-dlp#installation) installed and available on your system `PATH`
- [ffmpeg](https://ffmpeg.org/download.html) installed and available on your system `PATH` (required for merging high-resolution MP4 video+audio streams and extracting Audio MP3 files)

### Installation

1. Clone the repository:
   ```bash
   git clone https://github.com/HarryMofoka/Flux-Drop.git
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Start the application:
   ```bash
   npm start
   ```

## 📄 License

Distributed under the MIT License. See `LICENSE` for more information.

---
*Created with intent by Harry Mofoka.*
