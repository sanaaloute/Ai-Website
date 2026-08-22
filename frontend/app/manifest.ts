import type { MetadataRoute } from "next";
import { SITE_NAME } from "@/lib/seo";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: SITE_NAME,
    short_name: SITE_NAME,
    description: "AI-Website is an AI app builder that turns ideas into full-stack web applications in seconds.",
    start_url: "/",
    display: "standalone",
    background_color: "#0A0B10",
    theme_color: "#2563EB",
    icons: [
      {
        src: "/icon.png",
        sizes: "32x32",
        type: "image/png"
      },
      {
        src: "/logo-mark-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any"
      },
      {
        src: "/logo-mark.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any"
      }
    ]
  };
}
