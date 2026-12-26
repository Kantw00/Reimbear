import { Icon, type IconProps } from './Icon.tsx'

// The approved set of the brand guidelines.

export function ReceiptIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5 3h14v18l-2.3-2-2.4 2-2.3-2-2.3 2-2.4-2L5 21zM9 8h6M9 12h6" />
    </Icon>
  )
}
export function PhotoIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
      <circle cx="12" cy="13" r="3.4" />
    </Icon>
  )
}
export function TrainIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="6" y="3" width="12" height="14" rx="3" />
      <path d="M6 11h12M9 17l-2.5 4M15 17l2.5 4M9.5 14h.01M14.5 14h.01" />
    </Icon>
  )
}
export function MealIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21v-7M17 14c-3 0-3-11 0-11z" />
    </Icon>
  )
}
export function HotelIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3 19V6M3 16h18v3M21 16v-3a3 3 0 0 0-3-3h-7v6" />
      <circle cx="7" cy="11.5" r="2" />
    </Icon>
  )
}
export function MileageIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 16v-4l2-5h12l2 5v4zM4 12h16" />
      <circle cx="7.5" cy="17.5" r="2" />
      <circle cx="16.5" cy="17.5" r="2" />
    </Icon>
  )
}
export function SubmitIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 19V5M6 11l6-6 6 6" />
    </Icon>
  )
}
export function ApproveIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </Icon>
  )
}
export function RefuseIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Icon>
  )
}
export function WaitingIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3.5 2" />
    </Icon>
  )
}
export function ExportIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 4v11M7 10.5l5 5 5-5M4 20h16" />
    </Icon>
  )
}
export function BankIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3 9l9-5 9 5zM6 9v8M12 9v8M18 9v8M3 20h18" />
    </Icon>
  )
}
export function PeopleIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M3 20c0-8 12-8 12 0M16 5a3.5 3.5 0 0 1 0 6.5M18 14.5c2 1 3 3 3 5.5" />
    </Icon>
  )
}
export function RulesIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 7h9M19 7h1M4 17h1M11 17h9" />
      <circle cx="16" cy="7" r="2.5" />
      <circle cx="8" cy="17" r="2.5" />
    </Icon>
  )
}
export function SecurityIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z" />
    </Icon>
  )
}
export function SearchIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </Icon>
  )
}
export function OfflineIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3 3l18 18M8.5 15.5a5 5 0 0 1 6-.5M5 12a10 10 0 0 1 4-2.5M14 9a10 10 0 0 1 5 3M12 19h.01" />
    </Icon>
  )
}
export function WarningIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 4l9 16H3zM12 10v4.5M12 17.3h.01" />
    </Icon>
  )
}
// Icons that the components need, drawn on the same grid with the same line.

export function InfoIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.5M12 7.5h.01" />
    </Icon>
  )
}
export function ShowIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M2.5 12C4.7 7.7 8 5.5 12 5.5s7.3 2.2 9.5 6.5c-2.2 4.3-5.5 6.5-9.5 6.5S4.7 16.3 2.5 12z" />
      <circle cx="12" cy="12" r="3" />
    </Icon>
  )
}
export function HideIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3 3l18 18M10.2 5.7c.6-.1 1.2-.2 1.8-.2 4 0 7.3 2.2 9.5 6.5-.7 1.3-1.4 2.4-2.3 3.3M6.4 7.2C4.9 8.3 3.6 9.9 2.5 12c2.2 4.3 5.5 6.5 9.5 6.5 1.6 0 3-.3 4.4-1M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </Icon>
  )
}
export function ChevronDownIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6 9.5l6 6 6-6" />
    </Icon>
  )
}
export function SystemIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </Icon>
  )
}
export function LightIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
    </Icon>
  )
}
export function DarkIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z" />
    </Icon>
  )
}
export function CloseIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Icon>
  )
}
export function ChevronLeftIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M14.5 6l-6 6 6 6" />
    </Icon>
  )
}
export function ChevronRightIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M9.5 6l6 6-6 6" />
    </Icon>
  )
}
export function MenuIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </Icon>
  )
}
export function AccountIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c0-7 14-7 14 0" />
    </Icon>
  )
}
export function CompanyIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5 21V4h9v17M14 9h5v12M3 21h18M8.5 8h2M8.5 12h2M8.5 16h2" />
    </Icon>
  )
}
export function ActivityIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />
    </Icon>
  )
}
export function SignOutIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9" />
    </Icon>
  )
}
export function CategoryIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 4h8l8 8-8 8-8-8zM8.5 8.5h.01" />
    </Icon>
  )
}
export function BookIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5 4h14v16H7a2 2 0 0 1-2-2zM5 18a2 2 0 0 1 2-2h12M9 8h6" />
    </Icon>
  )
}
export function ZoomInIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5M11 8.5v5M8.5 11h5" />
    </Icon>
  )
}
export function ZoomOutIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5M8.5 11h5" />
    </Icon>
  )
}
export function RotateIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M19 12a7 7 0 1 1-2.5-5.4M19 4v4h-4" />
    </Icon>
  )
}
