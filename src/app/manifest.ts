import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Gym Agent — Tu compañero de entrenamiento",
    short_name: "Gym Agent",
    description: "Tu rutina, tus series y tus descansos en un solo lugar.",
    start_url: "/",
    display: "standalone",
    background_color: "#f4f6f9",
    theme_color: "#f0f3f8",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }, { src: "/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png" }],
  };
}
