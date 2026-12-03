/**
 * Picture fallback for PowerPoint imports: renders a .pptx to one PNG per visible slide with
 * LibreOffice (pptx → PDF) and pdf-to-img (PDF → PNG). Used for slides whose content Anthem
 * can't rebuild as editable elements (charts, SmartArt, freeform art…), and for "import as
 * pictures". LibreOffice is optional: without it, imports stay fully editable and the route
 * explains how to get pictures instead.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';

const CANDIDATES = [
  process.env.SOFFICE_PATH,
  process.env.LIBREOFFICE_PATH,
  'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
  'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
  '/Applications/LibreOffice.app/Contents/MacOS/soffice',
  '/usr/bin/soffice',
  '/usr/bin/libreoffice',
  '/usr/local/bin/soffice',
  '/usr/lib/libreoffice/program/soffice',
  '/opt/libreoffice/program/soffice',
  '/snap/bin/libreoffice',
];

/** The LibreOffice executable, or null when it isn't installed. */
export function findSoffice(): string | null {
  // SOFFICE_PATH=off turns the picture fallback off (tests, or servers where it is too slow).
  if (process.env.SOFFICE_PATH?.trim().toLowerCase() === 'off') return null;
  for (const candidate of CANDIDATES) {
    if (candidate && candidate.trim() && existsSync(candidate.trim())) return candidate.trim();
  }
  return null;
}

function run(command: string, args: string[], timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('LibreOffice took too long to convert the presentation.'));
    }, timeoutMs);
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(stderr.trim().split('\n').slice(-3).join(' ') || `LibreOffice exited with ${code}`));
    });
  });
}

/**
 * Renders every visible slide to a PNG (hidden slides are left out, matching the editable
 * import). Returns null when LibreOffice isn't available or the conversion fails.
 */
export async function renderPptxToImages(buffer: Buffer): Promise<Uint8Array[] | null> {
  const soffice = findSoffice();
  if (!soffice) return null;
  const workDir = join(config.tmpDir, `pptx-${randomUUID()}`);
  await mkdir(workDir, { recursive: true });
  try {
    const input = join(workDir, 'deck.pptx');
    await writeFile(input, buffer);
    // A private profile folder lets this run while the person has LibreOffice open.
    const profile = `file:///${join(workDir, 'profile').replace(/\\/g, '/').replace(/^\/+/, '')}`;
    await run(
      soffice,
      [`-env:UserInstallation=${profile}`, '--headless', '--norestore', '--convert-to', 'pdf', '--outdir', workDir, input],
      180_000,
    );
    const pdfName = (await readdir(workDir)).find((name) => name.toLowerCase().endsWith('.pdf'));
    if (!pdfName) return null;
    const { pdf } = await import('pdf-to-img');
    const document = await pdf(join(workDir, pdfName), { scale: 2 });
    const pages: Uint8Array[] = [];
    for await (const page of document) pages.push(page);
    return pages;
  } catch {
    return null;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
