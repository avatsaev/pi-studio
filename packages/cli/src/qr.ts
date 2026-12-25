import QRCode from "qrcode";

/**
 * Render a string as a QR code drawn with terminal block characters. Used for the URL and device
 * code of an `auth login` OAuth flow.
 */
export function renderQrToTerminal(text: string): Promise<string> {
  return QRCode.toString(text, { type: "terminal", small: true });
}
