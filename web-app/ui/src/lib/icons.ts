import {
  BellIcon, BookIcon, BriefcaseIcon, BugIcon, CalendarIcon, CameraIcon, CodeIcon, DatabaseIcon, FlaskConicalIcon, FolderIcon,
  GlobeIcon, HeartIcon, LeafIcon, LightbulbIcon, MessageSquareIcon, MusicIcon, PaletteIcon, RocketIcon, ShieldIcon,
  ShoppingCartIcon, StarIcon, TerminalIcon, WrenchIcon, ZapIcon, type LucideIcon,
} from "lucide-react"

/** Icons a user can give a section or a chat. The key is what the server stores. */
export const ICONS: Record<string, LucideIcon> = {
  folder: FolderIcon, code: CodeIcon, terminal: TerminalIcon, database: DatabaseIcon, globe: GlobeIcon, bug: BugIcon,
  rocket: RocketIcon, zap: ZapIcon, star: StarIcon, heart: HeartIcon, lightbulb: LightbulbIcon, flask: FlaskConicalIcon,
  book: BookIcon, briefcase: BriefcaseIcon, calendar: CalendarIcon, bell: BellIcon, message: MessageSquareIcon, cart: ShoppingCartIcon,
  palette: PaletteIcon, camera: CameraIcon, music: MusicIcon, leaf: LeafIcon, wrench: WrenchIcon, shield: ShieldIcon,
}
