import { Suspense } from "react";
import type { ReactNode } from "react";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import TestDayBar from "@/components/TestDayBar";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Gym Agent — Tu compañero de entrenamiento",
  description: "Tu rutina, tus series y tus descansos en un solo lugar. Entrená a tu ritmo con un coach que te acompaña.",
  icons: { icon: "/icon.svg", apple: "/apple-icon.png" },
  appleWebApp: { capable: true, title: "Gym Agent" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#f0f3f8" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="es-AR"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col"><TestDayBar /><Suspense fallback={<p style={{ margin: "40vh auto", color: "#62655c" }}>Cargando tu entrenamiento…</p>}>{children}</Suspense></body>
    </html>
  );
}
