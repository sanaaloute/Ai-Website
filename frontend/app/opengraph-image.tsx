import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import path from "node:path";

// Default social card for the whole site (brand mark on the dark blue
// background used by the landing page).
export const alt = "AI-Website — AI app builder";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OpenGraphImage() {
  const logo = await readFile(path.join(process.cwd(), "public", "logo-mark.png"));
  const logoSrc = `data:image/png;base64,${logo.toString("base64")}`;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background:
            "radial-gradient(circle at 20% 20%, rgba(59, 130, 246, 0.28), transparent 55%), radial-gradient(circle at 80% 80%, rgba(34, 211, 238, 0.16), transparent 50%), #0A0B10",
          color: "white",
          padding: 80,
          textAlign: "center"
        }}
      >
        <img src={logoSrc} alt="" width={140} height={140} style={{ marginBottom: 36 }} />
        <div style={{ fontSize: 72, fontWeight: 800, letterSpacing: "-2px", maxWidth: 900, lineHeight: 1.1 }}>
          AI-Website
        </div>
        <div
          style={{
            fontSize: 32,
            color: "#D4D4D8",
            marginTop: 24,
            maxWidth: 900
          }}
        >
          Turn a single prompt into a complete website.
        </div>
      </div>
    ),
    { ...size }
  );
}
