# MyShell Frontend & UI Design System

MyShell enforces a strict frontend design constitution (built on Tailwind CSS, Radix UI primitives, and `lucide-react` icons):

## 1. Navigation & Layout
- **Tabbed Architecture**: Major functional sections (such as MCP Connections and Tool Suites) use clean horizontal tabs (`<Tabs variant="line">`) with responsive horizontal scrolling.
- **CRUD Modals & Drawers**: All creation, editing, token issuance, and confirmation actions use Dialog (`<Dialog>`) and Sheet (`<Sheet>`) UI components instead of intrusive browser alerts or monolithic page reloads.

## 2. Visual Polish & Typography
- **Zero-Pill Discipline**: Avoid gratuitous rounded badges; prefer clean text metadata, subtle dot indicators (`size-1.5 rounded-full`), or inline `·` separators.
- **Tabular Numerals**: All metrics, latency measurements, byte sizes, and timestamps use `tabular-nums` for crisp alignment.
- **Micro-Interactions**: Smooth compositor-only CSS hover transitions (`opacity`, `transform`, concentric pulse indicators) on sparklines and interactive rows.
- **Bilingual Support**: Full English and Arabic (`dir="rtl"`) layout readiness with explicit `bdi` isolation for technical identifiers, tokens, and URLs.
