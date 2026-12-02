import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Blocks,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  Cpu,
  Download,
  FileText,
  Globe,
  History,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Square,
  Terminal,
  Trash2,
  Wrench,
  X,
  type IconNode,
} from 'lucide';

export const Icons = {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Blocks,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  Cpu,
  Download,
  FileText,
  Globe,
  History,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Square,
  Terminal,
  Trash2,
  Wrench,
  X,
} as const;

export function iconSvg(
  node: IconNode,
  options: { size?: number; className?: string; strokeWidth?: number } = {},
): string {
  const size = options.size ?? 15;
  const strokeWidth = options.strokeWidth ?? 1.75;
  const classAttr = options.className ? ` class="${options.className}"` : '';

  const children = node
    .map(([tag, attrs]) => {
      const attrStr = Object.entries(attrs)
        .map(([k, v]) => `${k}="${String(v)}"`)
        .join(' ');
      return `<${tag} ${attrStr}/>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"${classAttr} aria-hidden="true">${children}</svg>`;
}
