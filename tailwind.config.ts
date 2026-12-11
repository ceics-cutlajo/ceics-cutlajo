import type { Config } from "tailwindcss";

/**
 * Configuración Tailwind con tokens de identidad CUTLAJO
 * Basado en docs MEMORIA.md sección 2 + Manual de identidad CUTLAJO
 */
export default {
  content: ["./src/**/*.{ts,tsx,mdx}"],
  darkMode: ["class", '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        // Rojos UDG Transparencia (ver docs/design.md §2.1)
        brand: {
          red: "#701d14", // ladrillo profundo (dominante, hover de acento)
          wine: "#90303a", // vino — bandas de título blanco-sobre-rojo
          brick: "#9a2c1c", // ladrillo claro (acentos)
          crimson: "#86212b", // active/pressed
          maroon: "#4a2f32", // casi neutro profundo
        },
        // Rampa azul institucional (7 tonos base + derivados 50/800/900)
        navy: {
          50: "#eff2f8",
          100: "#B0BCD8",
          200: "#92A2C9",
          300: "#7388BA",
          400: "#546EAB",
          500: "#455A8C",
          600: "#36476E",
          700: "#27334F",
          800: "#1d2740",
          900: "#141b2e",
        },
        // Neutros fríos — armonizan con navy
        ink: {
          0: "#ffffff",
          50: "#f8f9fb",
          100: "#f1f3f6",
          150: "#e8ebf0",
          200: "#dde1e8",
          300: "#c3c9d4",
          400: "#949cab",
          500: "#646c7c",
          600: "#444c5c",
          700: "#2c3340",
          800: "#1b2029",
          900: "#0e1117",
        },
        // Semánticos
        // En hex (no var()) para que Tailwind pueda aplicar opacidad:
        // bg-accent/5, border-accent/30… Mismos valores que --accent en
        // globals.css.
        accent: {
          DEFAULT: "#90303a",
          deep: "#701d14",
        },
        // Superficies de apoyo (fondos de tabla, bloques citados, zonas de
        // carga). Antes se usaban sin estar definidas y no se dibujaban.
        bg: { 1: "#f8f9fb", 2: "#f1f3f6", 3: "#e8ebf0" },
        ok: { DEFAULT: "#1a6b42", soft: "#e7f2ec" },
        // Alias de ok: muchos componentes usan good-*; mismo valor.
        good: { DEFAULT: "#1a6b42", soft: "#e7f2ec" },
        warn: { DEFAULT: "#8a5c0a", soft: "#fbf3dd" },
        bad: { DEFAULT: "#a61e12", soft: "#fbeae8" },
        info: { DEFAULT: "#455A8C", soft: "#edf1f8" },
        // Semáforo de urgencia por días desde el sometimiento.
        // El amarillo #D9A514 es SOLO para puntos/dots; como texto usar warn.
        semaforo: { verde: "#1a6b42", amarillo: "#D9A514", rojo: "#a61e12" },
        // Sidebar (siempre navy)
        side: {
          bg: "#27334F",
          fg: "#f2f4f9",
          muted: "#92A2C9",
          hover: "#36476E",
          active: "#455A8C",
        },
      },
      fontFamily: {
        // Display: Barlow en pesos fuertes (minimalismo plano; sin serif).
        display: ["var(--font-barlow)", "Inter", "system-ui", "sans-serif"],
        // Body: humanist sans para texto corrido.
        body: ["var(--font-barlow)", "Inter", "system-ui", "sans-serif"],
        // Sans-only (sin caer a serif), para chips/badges/etiquetas pequeñas
        // donde el slab se vería pesado.
        sans: ["var(--font-barlow)", "Inter", "system-ui", "sans-serif"],
        mono: ['"JetBrains Mono"', '"IBM Plex Mono"', "ui-monospace", "monospace"],
      },
      fontSize: {
        "display-1": ["2.25rem", { lineHeight: "1.1", letterSpacing: "-0.02em", fontWeight: "700" }],
        "display-2": ["1.5rem", { lineHeight: "1.2", letterSpacing: "-0.01em", fontWeight: "600" }],
        "display-3": ["1.125rem", { lineHeight: "1.3", letterSpacing: "-0.005em", fontWeight: "600" }],
        eyebrow: ["0.75rem", { lineHeight: "1.4", letterSpacing: "0.08em", fontWeight: "600" }],
      },
      borderRadius: {
        xs: "2px",
        sm: "4px",
        md: "6px",
        lg: "8px",
        xl: "12px",
      },
      boxShadow: {
        sm: "0 0 0 1px rgba(20,27,46,0.05)",
        md: "0 1px 2px rgba(20,27,46,0.06), 0 0 0 1px rgba(20,27,46,0.05)",
        lg: "0 2px 8px rgba(20,27,46,0.08), 0 0 0 1px rgba(20,27,46,0.05)",
      },
      // Movimiento sobrio institucional (docs/design.md §8.13): desplazamientos
      // ≤ 8 px, 150–300 ms, una sola curva. globals.css los anula cuando el
      // sistema pide reducir movimiento.
      // Relleno `backwards` (no `both`): al terminar, el elemento queda sin
      // `transform`. Un transform residual volvería al elemento el marco de
      // referencia de sus hijos `position: fixed` (p. ej. un modal).
      transitionTimingFunction: {
        suave: "cubic-bezier(0.2, 0, 0, 1)",
      },
      animation: {
        "fade-in": "fadeIn 200ms cubic-bezier(0.2, 0, 0, 1) backwards",
        "fade-in-up": "fadeInUp 300ms cubic-bezier(0.2, 0, 0, 1) backwards",
        "scale-in": "scaleIn 200ms cubic-bezier(0.2, 0, 0, 1) backwards",
        "grow-x": "growX 600ms cubic-bezier(0.2, 0, 0, 1) backwards",
        "grow-y": "growY 200ms cubic-bezier(0.2, 0, 0, 1) backwards",
        despliegue: "despliegue 200ms cubic-bezier(0.2, 0, 0, 1) backwards",
        "toast-in": "toastIn 250ms cubic-bezier(0.2, 0, 0, 1) both",
        "toast-out": "toastOut 180ms ease-in both",
        resaltar: "resaltar 1800ms ease-out 1",
      },
      keyframes: {
        fadeIn: { "0%": { opacity: "0" }, "100%": { opacity: "1" } },
        fadeInUp: {
          "0%": { opacity: "0", transform: "translateY(6px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        scaleIn: {
          "0%": { opacity: "0", transform: "scale(0.97)" },
          "100%": { opacity: "1", transform: "scale(1)" },
        },
        growX: {
          "0%": { transform: "scaleX(0)" },
          "100%": { transform: "scaleX(1)" },
        },
        growY: {
          "0%": { transform: "scaleY(0)" },
          "100%": { transform: "scaleY(1)" },
        },
        // Contenido que se despliega (acordeones, detalles).
        despliegue: {
          "0%": { opacity: "0", transform: "translateY(-4px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        toastIn: {
          "0%": { opacity: "0", transform: "translateY(8px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        toastOut: {
          "0%": { opacity: "1", transform: "translateY(0)" },
          "100%": { opacity: "0", transform: "translateY(4px)" },
        },
        // Realce momentáneo de una constancia recién generada (voto, cierre).
        resaltar: {
          "0%": { boxShadow: "0 0 0 0 rgba(26, 107, 66, 0.45)" },
          "100%": { boxShadow: "0 0 0 10px rgba(26, 107, 66, 0)" },
        },
      },
    },
  },
  plugins: [],
} satisfies Config;
