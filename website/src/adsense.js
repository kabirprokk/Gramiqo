// Gramiqo Google AdSense Configuration
// Once your Google AdSense account is approved:
//   Option A (Recommended for Vercel):
//     Add VITE_ADSENSE_CLIENT (e.g. "ca-pub-1234567890123456")
//     and VITE_ADSENSE_SLOT   (e.g. "1234567890")
//     in Vercel -> Project Settings -> Environment Variables, then redeploy.
//   Option B (Direct in code):
//     Paste your ca-pub ID and Ad Unit Slot ID below and commit/push.

export const ADSENSE_CLIENT =
  (import.meta.env.VITE_ADSENSE_CLIENT || "").trim() || ""; // e.g. "ca-pub-1234567890123456"

export const ADSENSE_SLOT =
  (import.meta.env.VITE_ADSENSE_SLOT || "").trim() || ""; // e.g. "1234567890"

export const isAdSenseConfigured = () =>
  /^ca-pub-\d{10,20}$/.test(ADSENSE_CLIENT) && /^\d{6,20}$/.test(ADSENSE_SLOT);
