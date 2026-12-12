import type { Metadata, Viewport } from "next";
import { Barlow } from "next/font/google";
import { AnaliticaComite } from "@/components/layout/AnaliticaComite";
import "./globals.css";

// Barlow para todo el sistema (titulares en pesos fuertes, cuerpo en
// regulares); ver docs/design.md §4.
const barlow = Barlow({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  display: "swap",
  variable: "--font-barlow",
});

const TITULO =
  "CEICS CUTLAJO · Comité de Ética en Investigación en Ciencias de la Salud";
const DESCRIPCION =
  "Plataforma del Comité de Ética en Investigación en Ciencias de la Salud, División Salud, Centro Universitario de Tlajomulco, Universidad de Guadalajara.";

export const metadata: Metadata = {
  metadataBase: new URL("https://ceics-cutlajo.com"),
  title: TITULO,
  description: DESCRIPCION,
  applicationName: "CEICS CUTLAJO",
  authors: [{ name: "CEICS CUTLAJO" }],
  openGraph: {
    type: "website",
    locale: "es_MX",
    siteName: "CEICS CUTLAJO",
    title: TITULO,
    description: DESCRIPCION,
    images: [
      {
        url: "/og.png",
        width: 1200,
        height: 630,
        alt: "Escudo de la Universidad de Guadalajara y nombre del CEICS CUTLAJO",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: TITULO,
    description: DESCRIPCION,
    images: ["/og.png"],
  },
};

export const viewport: Viewport = {
  themeColor: "#27334F",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es" data-theme="light" className={barlow.variable}>
      <body>
        {children}
        <AnaliticaComite />
      </body>
    </html>
  );
}
