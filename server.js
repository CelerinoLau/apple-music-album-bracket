import express from 'express';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const port = Number(process.env.PORT || 3000);
const appOrigin = (process.env.APP_ORIGIN || '').trim();

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));

function getPrivateKey() {
  if (process.env.APPLE_PRIVATE_KEY) {
    return process.env.APPLE_PRIVATE_KEY.replace(/\\n/g, '\n');
  }
  if (process.env.APPLE_PRIVATE_KEY_BASE64) {
    return Buffer.from(process.env.APPLE_PRIVATE_KEY_BASE64, 'base64').toString('utf8');
  }
  const keyPath = process.env.APPLE_PRIVATE_KEY_PATH;
  if (!keyPath) throw new Error('Missing Apple Music private key configuration.');
  return fs.readFileSync(path.resolve(__dirname, keyPath), 'utf8');
}

function hasMusicKitConfiguration() {
  if (!process.env.APPLE_TEAM_ID || !process.env.APPLE_KEY_ID || !appOrigin) return false;
  if (process.env.APPLE_PRIVATE_KEY || process.env.APPLE_PRIVATE_KEY_BASE64) return true;
  const keyPath = process.env.APPLE_PRIVATE_KEY_PATH;
  return Boolean(keyPath && fs.existsSync(path.resolve(__dirname, keyPath)));
}

app.get('/api/config', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({
    automaticMusicKitAvailable: hasMusicKitConfiguration(),
    importAvailable: true
  });
});

app.get('/api/developer-token', (req, res) => {
  if (!hasMusicKitConfiguration()) {
    return res.status(503).json({
      error: '当前网站尚未配置 Apple Music 开发者凭证。你仍可使用下方的 XML 文件导入功能。'
    });
  }

  const requestOrigin = req.get('origin');
  if (requestOrigin && requestOrigin !== appOrigin) {
    return res.status(403).json({ error: 'Request origin is not allowed.' });
  }

  try {
    const now = Math.floor(Date.now() / 1000);
    const token = jwt.sign(
      {
        iss: process.env.APPLE_TEAM_ID,
        iat: now,
        exp: now + 30 * 60,
        origin: [appOrigin]
      },
      getPrivateKey(),
      {
        algorithm: 'ES256',
        header: { alg: 'ES256', kid: process.env.APPLE_KEY_ID, typ: 'JWT' }
      }
    );
    res.set('Cache-Control', 'no-store');
    return res.json({ developerToken: token });
  } catch (error) {
    console.error('Developer token generation failed:', error);
    return res.status(500).json({ error: 'Apple Music 授权服务暂时不可用，请检查网站运营方的服务器配置。' });
  }
});

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(port, '0.0.0.0', () => {
  console.log(`Album Bracket listening on port ${port}`);
});
