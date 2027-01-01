import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { isFfmpegAvailable } from '../services/googleAuth';

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, os.tmpdir()),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname) || '.webm';
      cb(null, `fp-video-in-${crypto.randomBytes(6).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: 250 * 1024 * 1024 },
});

function safeUnlink(filePath?: string): void {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Ignore cleanup errors
  }
}

export function createVideoRouter(): Router {
  const router = Router();

  router.post('/transcode', upload.single('video'), async (req, res) => {
    const inPath = req.file?.path;
    if (!inPath) {
      res.status(400).json({ error: 'No video file uploaded' });
      return;
    }

    if (!isFfmpegAvailable()) {
      safeUnlink(inPath);
      res.status(503).json({
        error: 'ffmpeg is not installed on the server; download the WebM recording directly.',
      });
      return;
    }

    const outPath = path.join(
      os.tmpdir(),
      `fp-video-out-${crypto.randomBytes(6).toString('hex')}.mp4`
    );

    const cleanup = () => {
      safeUnlink(inPath);
      safeUnlink(outPath);
    };

    res.on('close', cleanup);

    const fpsParam = Number(req.query.fps);
    const targetFps = fpsParam === 30 ? 30 : 60;
    const codecParam = String(req.query.codec || 'h264').toLowerCase();
    const targetCodec: 'h264' | 'hevc' = codecParam === 'hevc' ? 'hevc' : 'h264';
    const qualityParam = String(req.query.quality || 'standard').toLowerCase();
    const targetQuality: 'compact' | 'standard' | 'archival' =
      qualityParam === 'compact' || qualityParam === 'archival' ? qualityParam : 'standard';

    const codecArgs =
      targetCodec === 'hevc'
        ? [
            '-c:v',
            'libx265',
            '-tag:v',
            'hvc1',
            '-crf',
            targetQuality === 'compact' ? '24' : targetQuality === 'archival' ? '18' : '21',
            '-x265-params',
            'log-level=error',
          ]
        : [
            '-c:v',
            'libx264',
            '-profile:v',
            'high',
            '-level',
            '4.2',
            '-crf',
            targetQuality === 'compact' ? '21' : targetQuality === 'archival' ? '15' : '18',
          ];

    try {
      await new Promise<void>((resolve, reject) => {
        const proc = spawn('ffmpeg', [
          '-y',
          '-i',
          inPath,
          '-fps_mode',
          'cfr',
          '-r',
          String(targetFps),
          ...codecArgs,
          '-pix_fmt',
          'yuv420p',
          '-preset',
          'medium',
          '-movflags',
          '+faststart',
          '-an',
          outPath,
        ]);

        let stderr = '';
        proc.stderr.on('data', (chunk) => {
          stderr += chunk.toString();
        });
        proc.on('error', (err) => reject(err));
        proc.on('close', (code) => {
          if (code === 0 && fs.existsSync(outPath)) {
            resolve();
          } else {
            reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-400)}`));
          }
        });
      });

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="flight-passport-story.mp4"'
      );
      const stream = fs.createReadStream(outPath);
      stream.on('error', () => {
        cleanup();
        if (!res.headersSent) {
          res.status(500).json({ error: 'Failed to stream transcoded MP4' });
        }
      });
      stream.on('end', cleanup);
      stream.pipe(res);
    } catch (err) {
      cleanup();
      if (!res.headersSent) {
        res.status(500).json({ error: (err as Error).message });
      }
    }
  });

  return router;
}
