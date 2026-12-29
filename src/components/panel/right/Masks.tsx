import {
  Brush,
  BringToFront,
  Circle,
  Cloud,
  Droplet,
  Droplets,
  Eraser,
  SquareMousePointer,
  RectangleHorizontal,
  TriangleRight,
  User,
  Sun,
  Stamp,
  Bandage,
  Spline,
  MopSparkles,
  PenTool,
  Square,
  TextSearch,
  ScanFace,
  Magnet,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import Text from '../../ui/Text';
import { TextVariants, TextWeights } from '../../../types/typography';
import type { ParseKeys } from 'i18next';
import { Mask, MaskType } from '../../../types/masks';
import type { BrushSettings } from '../../../types/editor';

export const MASK_ICON_MAP: Record<Mask, any> = {
  [Mask.AiDepth]: BringToFront,
  [Mask.AiForeground]: User,
  [Mask.AiSky]: Cloud,
  [Mask.AiSubject]: SquareMousePointer,
  [Mask.AiText]: TextSearch,
  [Mask.AiFace]: ScanFace,
  [Mask.All]: RectangleHorizontal,
  [Mask.Brush]: Brush,
  [Mask.Flow]: Droplets,
  [Mask.MatchBrush]: Magnet,
  [Mask.Color]: Droplet,
  [Mask.Linear]: TriangleRight,
  [Mask.Luminance]: Sun,
  [Mask.Pen]: PenTool,
  [Mask.QuickEraser]: Eraser,
  [Mask.Radial]: Circle,
  [Mask.Rectangle]: Square,
  [Mask.Clone]: Stamp,
  [Mask.Heal]: Bandage,
  [Mask.Liquify]: Spline,
  [Mask.Retouch]: MopSparkles,
};

export const MASK_AI_TYPES: Array<MaskType> = [
  { disabled: false, icon: SquareMousePointer, name: 'Subject', type: Mask.AiSubject },
  { disabled: false, icon: Cloud, name: 'Sky', type: Mask.AiSky },
  { disabled: false, icon: User, name: 'Foreground', type: Mask.AiForeground },
  { disabled: false, icon: BringToFront, name: 'Depth', type: Mask.AiDepth },
  { disabled: false, icon: TextSearch, name: 'Text', type: Mask.AiText },
  { disabled: false, icon: ScanFace, name: 'Face', type: Mask.AiFace },
];

export const FACE_PARTS = [
  'faceSkin',
  'bodySkin',
  'eyebrows',
  'eyeWhites',
  'iris',
  'lips',
  'teeth',
  'nose',
  'hair',
] as const;
export type FacePart = (typeof FACE_PARTS)[number];

export const MASK_BASIC_TYPES: Array<MaskType> = [
  { disabled: false, icon: Brush, name: 'Brush', type: Mask.Brush },
  { disabled: false, icon: TriangleRight, name: 'Linear', type: Mask.Linear },
  { disabled: false, icon: Circle, name: 'Radial', type: Mask.Radial },
  { disabled: false, icon: Square, name: 'Rectangle', type: Mask.Rectangle },
  { disabled: false, icon: PenTool, name: 'Pen', type: Mask.Pen },
];

export const MASK_RANGE_TYPES: Array<MaskType> = [
  { disabled: false, icon: Droplet, name: 'Color', type: Mask.Color },
  { disabled: false, icon: Sun, name: 'Luminance', type: Mask.Luminance },
  { disabled: false, icon: RectangleHorizontal, name: 'Whole Image', type: Mask.All },
];

export const ALL_MASK_TYPES = [...MASK_AI_TYPES, ...MASK_BASIC_TYPES, ...MASK_RANGE_TYPES];

export const AI_DIRECT_PATCH_TYPES: Array<MaskType> = [
  {
    disabled: false,
    icon: Stamp,
    name: 'Clone',
    type: Mask.Clone,
  },
  {
    disabled: false,
    icon: Bandage,
    name: 'Heal',
    type: Mask.Heal,
  },
];

export const AI_TOUCH_UP_TYPES: Array<MaskType> = [
  {
    disabled: false,
    icon: Spline,
    name: 'Liquify',
    type: Mask.Liquify,
  },
  {
    disabled: false,
    icon: MopSparkles,
    name: 'Retouch',
    type: Mask.Retouch,
  },
];

export const AI_GENERATIVE_CREATION_TYPES: Array<MaskType> = [
  {
    disabled: false,
    icon: SquareMousePointer,
    name: 'Subject',
    type: Mask.AiSubject,
  },
  {
    disabled: false,
    icon: User,
    name: 'Foreground',
    type: Mask.AiForeground,
  },
  {
    disabled: false,
    icon: Brush,
    name: 'Brush',
    type: Mask.Brush,
  },
  {
    disabled: false,
    icon: TriangleRight,
    name: 'Linear',
    type: Mask.Linear,
  },
  {
    disabled: false,
    icon: Circle,
    name: 'Radial',
    type: Mask.Radial,
  },
  {
    disabled: false,
    icon: Square,
    name: 'Rectangle',
    type: Mask.Rectangle,
  },
  {
    disabled: false,
    icon: PenTool,
    name: 'Pen',
    type: Mask.Pen,
  },
];

export const AI_SUB_MASK_COMPONENT_TYPES: Array<MaskType> = [
  ...AI_DIRECT_PATCH_TYPES,
  ...AI_TOUCH_UP_TYPES,
  ...AI_GENERATIVE_CREATION_TYPES,
];

export function NewMaskDropZone({ isOver, textKey }: { isOver: boolean; textKey: ParseKeys }) {
  const { t } = useTranslation();
  return (
    <motion.div
      layout
      initial={{ opacity: 0, height: 0, marginTop: 0 }}
      animate={{ opacity: 1, height: 'auto', marginTop: '4px' }}
      exit={{ opacity: 0, height: 0, marginTop: 0 }}
      transition={{ duration: 0.2, ease: 'easeOut' }}
      className={`p-3 rounded-lg text-center ${isOver ? 'border border-accent/80 bg-bg-tertiary/50' : ''}`}
    >
      <Text weight={TextWeights.medium}>{t(textKey)}</Text>
    </motion.div>
  );
}

export function StylusDynamicsControls({
  settings,
  onSettingsChange,
}: {
  settings: BrushSettings;
  onSettingsChange: (updater: (prev: BrushSettings | null) => BrushSettings) => void;
}) {
  const { t } = useTranslation();
  const pressureSize = settings.pressureSize !== false;
  const pressureOpacity = settings.pressureOpacity !== false;
  const tiltDynamics = settings.tiltDynamics !== false;

  const toggle = (key: 'pressureSize' | 'pressureOpacity' | 'tiltDynamics', current: boolean) => {
    onSettingsChange((prev) => ({
      ...(prev ?? settings),
      [key]: !current,
    }));
  };

  const options = [
    {
      key: 'pressureSize' as const,
      active: pressureSize,
      label: t('editor.masks.brush.pressureSize'),
      tooltip: t('editor.masks.brush.pressureSizeTooltip'),
    },
    {
      key: 'pressureOpacity' as const,
      active: pressureOpacity,
      label: t('editor.masks.brush.pressureOpacity'),
      tooltip: t('editor.masks.brush.pressureOpacityTooltip'),
    },
    {
      key: 'tiltDynamics' as const,
      active: tiltDynamics,
      label: t('editor.masks.brush.tilt'),
      tooltip: t('editor.masks.brush.tiltTooltip'),
    },
  ];

  return (
    <div className="mt-2.5">
      <Text variant={TextVariants.label} className="mb-1.5 block select-none">
        {t('editor.masks.brush.stylus')}
      </Text>
      <div className="grid grid-cols-3 gap-1.5">
        {options.map((opt) => (
          <button
            key={opt.key}
            type="button"
            aria-pressed={opt.active}
            data-tooltip={opt.tooltip}
            onClick={() => toggle(opt.key, opt.active)}
            className={`min-h-9 [@media(pointer:coarse)]:min-h-11 px-2 rounded-md text-xs font-medium flex items-center justify-center transition-colors border select-none ${
              opt.active
                ? 'bg-accent text-button-text border-transparent'
                : 'bg-surface text-text-secondary hover:text-text-primary border-border-color/30'
            }`}
          >
            <span className="truncate">{opt.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
