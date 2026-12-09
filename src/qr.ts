import qrcode from "qrcode-generator";

/** SVG instead of PNG: no canvas/native image library, and <img> accepts SVG. */
export function qrSvg(payload: string): string {
  const qr = qrcode(0, "M");
  qr.addData(payload);
  qr.make();
  return qr.createSvgTag({ cellSize: 8, margin: 2 }).replace("<path ", '<path fill="#17392f" ');
}
