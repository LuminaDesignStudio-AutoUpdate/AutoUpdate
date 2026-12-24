import React from "react";

interface IconProps {
  size?: number;
}

export const SelectIcon: React.FC<IconProps> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <path d="M5 3.5L18.5 13L12 14.3L9 20.5L5 3.5Z" fill="currentColor" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
  </svg>
);

export const DirectSelectIcon: React.FC<IconProps> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <path d="M5 3.5L18.5 13L12 14.3L9 20.5L5 3.5Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
    <rect x="15.5" y="15.5" width="4.5" height="4.5" fill="currentColor" rx="0.5" />
  </svg>
);

export const PenIcon: React.FC<IconProps> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <path d="M12 3L18 11.5L14.5 19H9.5L6 11.5L12 3Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    <path d="M12 3V11.5" stroke="currentColor" strokeWidth="1.5" />
    <circle cx="12" cy="12" r="1.6" fill="currentColor" />
    <path d="M8 21H16" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);

export const AnchorPointIcon: React.FC<IconProps> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <path d="M3 19C7 19 9 15.5 12 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    <path d="M12 9C15 15.5 17 19 21 19" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    <path d="M5.5 8.5L12 9L18.5 8.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    <circle cx="5.5" cy="8.5" r="1.7" fill="#ffffff" stroke="currentColor" strokeWidth="1.2" />
    <circle cx="18.5" cy="8.5" r="1.7" fill="#ffffff" stroke="currentColor" strokeWidth="1.2" />
    <rect x="9.6" y="6.6" width="4.8" height="4.8" fill="currentColor" rx="0.6" />
  </svg>
);

export const PencilIcon: React.FC<IconProps> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <path d="M4 20L8.5 18.8L19.2 8.1C20 7.3 20 6 19.2 5.2L18.8 4.8C18 4 16.7 4 15.9 4.8L5.2 15.5L4 20Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    <path d="M14 6.8L17.2 10" stroke="currentColor" strokeWidth="1.5" />
  </svg>
);

export const RectIcon: React.FC<IconProps> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <rect x="4" y="6" width="16" height="12" rx="1.2" stroke="currentColor" strokeWidth="1.7" />
  </svg>
);

export const EllipseIcon: React.FC<IconProps> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <ellipse cx="12" cy="12" rx="8" ry="6.2" stroke="currentColor" strokeWidth="1.7" />
  </svg>
);

export const LineIcon: React.FC<IconProps> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <path d="M5 19L19 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    <circle cx="5" cy="19" r="1.8" fill="currentColor" />
    <circle cx="19" cy="5" r="1.8" fill="currentColor" />
  </svg>
);

export const HandIcon: React.FC<IconProps> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <path d="M8.5 12V6.5C8.5 5.7 9.2 5 10 5C10.8 5 11.5 5.7 11.5 6.5V11M11.5 11V5.5C11.5 4.7 12.2 4 13 4C13.8 4 14.5 4.7 14.5 5.5V11M14.5 11V7C14.5 6.2 15.2 5.5 16 5.5C16.8 5.5 17.5 6.2 17.5 7V14.5C17.5 17.8 14.8 20 11.8 20C9.4 20 7.6 18.7 6.5 16.5L4.6 12.8C4.2 12 4.6 11 5.4 10.7C6.1 10.4 6.9 10.8 7.3 11.5L8.5 13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const UndoIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <path d="M9 14L4 9L9 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M4 9H15C18.3 9 20.5 11.2 20.5 14.5C20.5 17.5 18.3 19.5 15 19.5H11" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

export const RedoIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <path d="M15 14L20 9L15 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M20 9H9C5.7 9 3.5 11.2 3.5 14.5C3.5 17.5 5.7 19.5 9 19.5H13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

export const EyeIcon: React.FC<IconProps> = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <path d="M2 12C4.5 7.5 8 5.5 12 5.5C16 5.5 19.5 7.5 22 12C19.5 16.5 16 18.5 12 18.5C8 18.5 4.5 16.5 2 12Z" stroke="currentColor" strokeWidth="1.7" />
    <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.7" />
  </svg>
);

export const EyeOffIcon: React.FC<IconProps> = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <path d="M3 3L21 21" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    <path d="M10.5 6C11 5.8 11.5 5.8 12 5.8C16 5.8 19.5 7.8 22 12C21.1 13.6 20 14.9 18.8 15.9M6.2 8.2C4.6 9.2 3.2 10.5 2 12C4.5 16.2 8 18.2 12 18.2C13.4 18.2 14.7 17.9 15.9 17.4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
  </svg>
);

export const LockIcon: React.FC<IconProps> = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <rect x="5" y="11" width="14" height="9" rx="2" stroke="currentColor" strokeWidth="1.7" />
    <path d="M8 11V8C8 5.8 9.8 4 12 4C14.2 4 16 5.8 16 8V11" stroke="currentColor" strokeWidth="1.7" />
  </svg>
);

export const UnlockIcon: React.FC<IconProps> = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <rect x="5" y="11" width="14" height="9" rx="2" stroke="currentColor" strokeWidth="1.7" />
    <path d="M8 11V8C8 5.8 9.8 4 12 4C13.7 4 15.1 5 15.7 6.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
  </svg>
);

export const TrashIcon: React.FC<IconProps> = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <path d="M4 7H20M9 7V5H15V7M7 7L8 19H16L17 7" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const SwapIcon: React.FC<IconProps> = ({ size = 12 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <path d="M7 7H17V17" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M10 4L7 7L10 10M14 14L17 17L20 14" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const TypeIcon: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 6V4H19V6" />
    <path d="M12 4V20" />
    <path d="M9 20H15" />
  </svg>
);

export const ShapeBuilderIcon: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="9.5" cy="10" r="5.5" />
    <circle cx="14.5" cy="14" r="5.5" />
    <path d="M16.5 4.5L19.5 7.5M19.5 4.5L16.5 7.5" strokeWidth="1.6" />
  </svg>
);

export const MeshIcon: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <rect x="4" y="4" width="16" height="16" rx="2" />
    <path d="M4 12C9 9.5 15 14.5 20 12" />
    <path d="M12 4C9.5 9 14.5 15 12 20" />
    <circle cx="12" cy="12" r="1.8" fill="currentColor" />
  </svg>
);

export const EyedropperIcon: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14.5 5.5L18.5 9.5" />
    <path d="M16.2 3.8a2.3 2.3 0 0 1 3.3 3.3l-2.3 2.3-4-4 2.3-2.3z" />
    <path d="M13.2 6.8L5.5 14.5L4.5 19.5L9.5 18.5L17.2 10.8" />
  </svg>
);

export const ArtboardToolIcon: React.FC = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 2v4M2 6h4M18 2v4M22 6h-4M6 22v-4M2 18h4M18 22v-4M22 18h-4" />
    <rect x="6" y="6" width="12" height="12" rx="1" />
  </svg>
);

export const GradientIcon: React.FC<IconProps> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <defs>
      <linearGradient id="dl-grad-tool-ic" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stopColor="currentColor" stopOpacity="0.15" />
        <stop offset="100%" stopColor="currentColor" stopOpacity="0.92" />
      </linearGradient>
    </defs>
    <rect x="3" y="4" width="18" height="16" rx="2.5" fill="url(#dl-grad-tool-ic)" />
    <line x1="6" y1="12" x2="18" y2="12" strokeWidth="1.6" />
    <circle cx="6" cy="12" r="2" fill="currentColor" />
    <circle cx="18" cy="12" r="2" fill="currentColor" />
  </svg>
);
