import clsx from 'clsx';
import type { MouseEventHandler, PointerEventHandler } from 'react';
import { Orientation } from '../../types/ui';

interface ResizerProps {
  direction: Orientation;
  onMouseDown: PointerEventHandler<HTMLDivElement>;
  onDoubleClick?: MouseEventHandler<HTMLDivElement>;
  showPill?: boolean;
}

const Resizer = ({ direction, onMouseDown, onDoubleClick, showPill = false }: ResizerProps) => (
  <div
    className={clsx('shrink-0 bg-transparent z-10 touch-none flex items-center justify-center', {
      'w-2 cursor-col-resize touch-resizer-x': direction === Orientation.Vertical,
      'cursor-row-resize touch-resizer-y': direction === Orientation.Horizontal,
      'h-6': direction === Orientation.Horizontal && showPill,
      'h-2': direction === Orientation.Horizontal && !showPill,
    })}
    role="separator"
    aria-orientation={direction === Orientation.Vertical ? 'vertical' : 'horizontal'}
    onPointerDown={onMouseDown}
    onDoubleClick={onDoubleClick}
    style={{ touchAction: 'none' }}
  >
    {showPill && <div className="w-10 h-1 rounded-full bg-text-secondary/40 pointer-events-none" />}
  </div>
);

export default Resizer;
