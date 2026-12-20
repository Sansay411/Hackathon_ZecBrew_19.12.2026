import QRCode from 'qrcode';

const INK = '#14120d';

/**
 * The same code as the PNG, drawn with solid square modules: that is what a weak camera reads best.
 * A small square in the middle stays empty for the logo; level M restores what it hides.
 */
export function qrArt(text) {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = modules.size;
  const pad = 2; // the white card around the image adds the rest of the quiet zone
  const hole = Math.round(n * 0.15) | 1; // odd, so it sits exactly in the middle
  const from = (n - hole) / 2;
  const finder = (r, c) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  const covered = (r, c) => r >= from && r < from + hole && c >= from && c < from + hole;
  const dark = (r, c) => c >= 0 && c < n && Boolean(modules.get(r, c)) && !finder(r, c) && !covered(r, c);

  let strokes = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!dark(r, c) || dark(r, c - 1)) continue;
      let end = c;
      while (dark(r, end + 1)) end++;
      strokes += `M${c + pad} ${r + pad}h${end - c + 1}v1h-${end - c + 1}z`;
    }
  }
  // Rounded outer corners on the finders make some scanners miss the code, so only the centre is round.
  const eye = (r, c) => `<rect x="${c + pad + 0.5}" y="${r + pad + 0.5}" width="6" height="6" fill="none" stroke="${INK}"/>`
    + `<rect x="${c + pad + 2}" y="${r + pad + 2}" width="3" height="3" rx="0.4" fill="${INK}"/>`;
  const side = n + pad * 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" width="560" height="560">`
    + `<rect width="${side}" height="${side}" fill="#fff"/>`
    + `<path d="${strokes}" fill="${INK}"/>`
    + eye(0, 0) + eye(0, n - 7) + eye(n - 7, 0) + '</svg>';
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
