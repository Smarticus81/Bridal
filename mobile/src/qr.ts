import qrcode from "qrcode-generator";
import { invitation } from "./links.ts";

// Generate locally. Private fitting tokens must never reach a third-party QR service.
export function invitationQr(raw: string) {
  const link = invitation(raw);
  if (!link) return null;
  const code = qrcode(0, "M");
  code.addData(link);
  code.make();
  return code.createDataURL(10, 40);
}
