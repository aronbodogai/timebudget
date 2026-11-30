import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = fileURLToPath(new URL('../', import.meta.url));
const cache = resolve(root, '.wrangler');
const output = resolve(root, 'src/client/rules-video');
const ffmpeg = process.argv[2] ? resolve(process.argv[2]) : 'ffmpeg';
const languages = ['en', 'hu'];
const marks = ['◷', '10:00', '19', '●', '0:05', '09:58', '■', '◆', '↓', '='];

await mkdir(cache, { recursive: true });
const work = await mkdtemp(join(cache, 'rules-video-'));
let browser;
try {
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  await page.setContent('<style>body { margin: 0 }</style><canvas width="960" height="540"></canvas>');
  for (const language of languages) {
    const catalog = JSON.parse(await readFile(resolve(root, `src/shared/i18n/${language}.json`), 'utf8'));
    const sequence = [];
    for (const [index, mark] of marks.entries()) {
      const caption = catalog.ex[`s${index + 1}`];
      const name = `${language}-${index}.png`;
      const seconds = Math.max(3.5, caption.length / 15);
      await page.evaluate(({ app, caption, index, mark, count }) => {
        const ctx = document.querySelector('canvas').getContext('2d');
        const rounded = (x, y, width, height, radius, color) => {
          ctx.beginPath();
          ctx.roundRect(x, y, width, height, radius);
          ctx.fillStyle = color;
          ctx.fill();
        };
        ctx.fillStyle = '#10121a';
        ctx.fillRect(0, 0, 960, 540);
        rounded(40, 36, 880, 468, 24, '#191c27');
        ctx.fillStyle = '#b8bcd0';
        ctx.font = '600 24px system-ui';
        ctx.textAlign = 'left';
        ctx.fillText(app, 72, 82);
        ctx.strokeStyle = '#ffc478';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(480, 169, 82, 0, Math.PI * 2);
        ctx.stroke();
        for (let tick = 0; tick < 60; tick++) {
          const angle = tick * Math.PI / 30;
          const inner = tick % 5 === 0 ? 62 : 68;
          ctx.strokeStyle = tick % 5 === 0 ? '#ffc478' : '#61513f';
          ctx.beginPath();
          ctx.moveTo(480 + inner * Math.cos(angle), 169 + inner * Math.sin(angle));
          ctx.lineTo(480 + 75 * Math.cos(angle), 169 + 75 * Math.sin(angle));
          ctx.stroke();
        }
        ctx.fillStyle = '#ffc478';
        ctx.font = '700 46px ui-monospace, Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(mark, 480, 169);
        ctx.font = '650 42px system-ui';
        const lines = [''];
        for (const word of caption.split(' ')) {
          const current = lines.length - 1;
          const candidate = lines[current] ? `${lines[current]} ${word}` : word;
          if (ctx.measureText(candidate).width > 810 && lines[current]) lines.push(word);
          else lines[current] = candidate;
        }
        ctx.fillStyle = '#f3f3fa';
        for (const [row, line] of lines.entries()) {
          ctx.fillText(line, 480, 315 + (row - (lines.length - 1) / 2) * 44);
        }
        const width = (814 - (count - 1) * 6) / count;
        for (let scene = 0; scene < count; scene++) {
          rounded(73 + scene * (width + 6), 473, width, 4, 2, scene <= index ? '#ffc478' : '#34394c');
        }
        ctx.textBaseline = 'alphabetic';
      }, { app: catalog.app, caption, index, mark, count: marks.length });
      await page.screenshot({ path: join(work, name) });
      sequence.push(`file '${name}'`, `duration ${seconds.toFixed(3)}`);
    }
    sequence.push(sequence.at(-2));
    const list = join(work, `${language}.txt`);
    await writeFile(list, `${sequence.join('\n')}\n`);
    execFileSync(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', `${language}.txt`,
      '-r', '12', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '24', '-movflags', '+faststart',
      `${language}.mp4`,
    ], { cwd: work, stdio: 'inherit' });
  }
  await mkdir(output, { recursive: true });
  for (const language of languages) await copyFile(join(work, `${language}.mp4`), join(output, `${language}.mp4`));
} finally {
  await browser?.close();
  if (dirname(work) === cache) await rm(work, { recursive: true, force: true });
}
