import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, FC } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronRight } from 'lucide-react';
import { Option as AppOption, OPTION_SEPARATOR } from '../types/ui';
import clsx from 'clsx';
import Shortcut from '../components/ui/Shortcut';
import { useShortcut } from '../hooks/useShortcuts';
import { readSafeAreaInsets } from '../utils/stylus';

interface ContextMenuProviderProps {
  children: any;
}

interface Option extends AppOption {
  customComponent?: FC<any>;
  customProps?: any;
}

interface MenuItemProps {
  hideContextMenu(): void;
  path: number[];
  option: Option;
  iconSlot: boolean;
}

const hasIcons = (options: Array<Option>) => options.some((option) => option.icon);

const customOf = (options: Array<Option>) => (options.length === 1 && options[0].customComponent ? options[0] : null);

const MENU_GAP = 4;
const VIEWPORT_MARGIN = 10;

export type MenuPlacement = 'below-start' | 'above-center';

interface MenuAnchor {
  rect: DOMRect;
  placement: MenuPlacement;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

const safeViewportBounds = () => {
  const insets = readSafeAreaInsets();
  const top = insets.top + VIEWPORT_MARGIN;
  const bottom = window.innerHeight - insets.bottom - VIEWPORT_MARGIN;
  const left = insets.left + VIEWPORT_MARGIN;
  const right = window.innerWidth - insets.right - VIEWPORT_MARGIN;
  return {
    top,
    bottom,
    left,
    right,
    maxHeight: Math.max(120, bottom - top),
    maxWidth: Math.max(160, right - left),
  };
};

const anchoredPosition = ({ rect, placement }: MenuAnchor, width: number, height: number) => {
  const bounds = safeViewportBounds();
  const clampedHeight = Math.min(height, bounds.maxHeight);
  const below = rect.bottom + MENU_GAP;
  const above = rect.top - clampedHeight - MENU_GAP;
  const fitsBelow = below + clampedHeight <= bounds.bottom;
  const fitsAbove = above >= bounds.top;
  const onTop = placement === 'above-center' ? fitsAbove || !fitsBelow : !fitsBelow && fitsAbove;
  const left = placement === 'above-center' ? rect.left + rect.width / 2 - width / 2 : rect.left;
  return {
    left: clamp(left, bounds.left, bounds.right - width),
    top: clamp(onTop ? above : below, bounds.top, bounds.bottom - clampedHeight),
    origin: `${placement === 'above-center' ? 'center' : 'left'} ${onTop ? 'bottom' : 'top'}`,
    maxHeight: bounds.maxHeight,
  };
};

interface SubMenuProps {
  cancelCloseSubmenu(): void;
  closeSubmenu(path: number[]): void;
  hideContextMenu(): void;
  options: Array<Option>;
  parentRef: any;
  parentPath: number[];
}

const ContextMenuContext = createContext('dark');

export const useContextMenu = (): any => {
  return useContext(ContextMenuContext);
};

function SubMenu({ cancelCloseSubmenu, closeSubmenu, hideContextMenu, options, parentRef, parentPath }: SubMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [style, setStyle] = useState<any>({ opacity: 0 });
  const [safeAreaPath, setSafeAreaPath] = useState<string | null>(null);
  const [menuHeight, setMenuHeight] = useState(0);

  const customOption = customOf(options);
  const CustomComponent = customOption?.customComponent;
  const isInteractiveSubmenu = Boolean(customOption);

  useEffect(() => {
    if (!menuRef.current) {
      return;
    }
    const resizeObserver = new ResizeObserver(([entry]) => setMenuHeight(entry.contentRect.height));
    resizeObserver.observe(menuRef.current);
    return () => resizeObserver.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (parentRef?.current && menuRef?.current) {
      const parentRect = parentRef.current.getBoundingClientRect();
      const menuEl = menuRef.current;

      const subMenuWidth = menuEl?.offsetWidth || 256;
      const subMenuHeight = menuEl?.offsetHeight || 100;

      if (subMenuWidth === 0 || subMenuHeight === 0) {
        return;
      }

      const bounds = safeViewportBounds();
      const clampedHeight = Math.min(subMenuHeight, bounds.maxHeight);
      let top = parentRect.top;
      let left = parentRect.right - 4;

      if (left + subMenuWidth > bounds.right) {
        left = parentRect.left - subMenuWidth + 4;
      }
      left = clamp(left, bounds.left, bounds.right - subMenuWidth);
      top = clamp(top, bounds.top, bounds.bottom - clampedHeight);

      setStyle({ top: `${top}px`, left: `${left}px`, opacity: 1, maxHeight: `${bounds.maxHeight}px` });

      const isRightSide = left >= parentRect.right - 10;
      let path: string;

      if (isRightSide) {
        path = `
          M ${parentRect.right} ${parentRect.top}
          L ${left} ${top}
          L ${left} ${top + subMenuHeight}
          L ${parentRect.right} ${parentRect.bottom}
          Z
        `;
      } else {
        path = `
          M ${parentRect.left} ${parentRect.top}
          L ${left + subMenuWidth} ${top}
          L ${left + subMenuWidth} ${top + subMenuHeight}
          L ${parentRect.left} ${parentRect.bottom}
          Z
        `;
      }
      setSafeAreaPath(path);
    }
  }, [parentRef, options, menuHeight]);

  const iconSlot = hasIcons(options);

  const menuMarkup = (
    <>
      {safeAreaPath && (
        <svg
          className="fixed top-0 left-0 w-full h-full pointer-events-none z-100"
          style={{ width: '100vw', height: '100vh' }}
        >
          <path
            d={safeAreaPath}
            fill="transparent"
            className="pointer-events-auto cursor-default"
            onMouseEnter={cancelCloseSubmenu}
          />
        </svg>
      )}

      <motion.div
        animate={{ opacity: 1, scale: 1 }}
        className="fixed z-101"
        exit={{ opacity: 0, scale: 0.95 }}
        initial={{ opacity: 0, scale: 0.95 }}
        onContextMenu={(e: any) => e.preventDefault()}
        onMouseEnter={cancelCloseSubmenu}
        onMouseLeave={() => {
          if (!isInteractiveSubmenu) {
            closeSubmenu(parentPath);
          }
        }}
        ref={menuRef}
        style={style}
        transition={{ duration: 0.1, ease: 'easeOut' }}
      >
        <div
          className={clsx(
            'backdrop-blur-md rounded-lg shadow-xl overflow-y-auto',
            !CustomComponent && 'bg-surface/95 p-1.5 w-max min-w-56 max-w-[min(18rem,calc(100vw-1.5rem))]',
          )}
          style={style.maxHeight ? { maxHeight: style.maxHeight } : undefined}
          role="menu"
        >
          {CustomComponent && customOption ? (
            <CustomComponent {...customOption.customProps} hideContextMenu={hideContextMenu} />
          ) : (
            options.map((option: any, index: number) => (
              <MenuItem
                hideContextMenu={hideContextMenu}
                key={index}
                option={option}
                path={[...parentPath, index]}
                iconSlot={iconSlot}
              />
            ))
          )}
        </div>
      </motion.div>
    </>
  );

  return createPortal(menuMarkup, document.body);
}

function MenuItem({ option, path, hideContextMenu, iconSlot }: MenuItemProps) {
  const { activeSubmenu, openSubmenu, closeSubmenu, cancelCloseSubmenu } = useContextMenu();
  const itemRef = useRef(null);
  const hoverTimeoutRef = useRef<any>(null);
  const hasInteractiveSubmenu = Boolean(option.submenu?.length === 1 && option.submenu[0].customComponent);
  const shortcut = useShortcut(option.submenu ? null : option.shortcut);

  const isSubmenuOpen =
    option.submenu &&
    activeSubmenu &&
    activeSubmenu.length >= path.length &&
    path.every((val, i) => val === activeSubmenu[i]);

  const handleMouseEnter = () => {
    cancelCloseSubmenu();
    hoverTimeoutRef.current = setTimeout(() => {
      if (option.disabled) {
        const parentPath = path.slice(0, -1);
        openSubmenu(parentPath.length > 0 ? parentPath : null);
        return;
      }
      if (option.submenu) {
        openSubmenu(path);
      } else {
        const parentPath = path.slice(0, -1);
        openSubmenu(parentPath.length > 0 ? parentPath : null);
      }
    }, 150);
  };

  const handleMouseLeave = () => {
    if (hoverTimeoutRef.current) {
      clearTimeout(hoverTimeoutRef.current);
    }

    if (option.submenu && !option.disabled && !hasInteractiveSubmenu) {
      closeSubmenu(path);
    }
  };

  if (option.type === OPTION_SEPARATOR) {
    return <div className="h-px bg-text-secondary/20 my-1 mx-2" />;
  }

  return (
    <div onMouseEnter={handleMouseEnter} onMouseLeave={handleMouseLeave} className="relative">
      <button
        className={`
          w-full text-left px-3 py-1.5 text-sm rounded-md flex items-center gap-3 justify-between
          transition-colors duration-150
          ${option.isDestructive ? 'text-red-400 hover:bg-red-500/20' : 'text-text-primary hover:bg-menu-hover'}
          ${option.disabled ? 'text-text-secondary bg-transparent cursor-not-allowed' : ''}
        `}
        disabled={option.disabled}
        onClick={() => {
          if (!option.disabled && !option.submenu && option.onClick) {
            option.onClick();
            hideContextMenu();
          }
          if (!option.disabled && option.submenu) {
            openSubmenu(path);
          }
        }}
        onMouseDown={(event) => {
          if (event.button !== 2) return;
          event.preventDefault();
          event.stopPropagation();
          if (!option.disabled && !option.submenu && option.onRightClick) {
            option.onRightClick();
            hideContextMenu();
          }
        }}
        ref={itemRef}
        role="menuitem"
        aria-keyshortcuts={shortcut['aria-keyshortcuts']}
        data-tooltip={option.tooltip}
      >
        <div className="flex items-center gap-3">
          {option.color && <div className="w-3 h-3 rounded-full" style={{ backgroundColor: option.color }}></div>}
          {option.icon ? <option.icon size={16} /> : iconSlot && !option.color && <span className="w-4 shrink-0" />}
          <span>{option.label}</span>
        </div>
        <Shortcut keys={shortcut['data-shortcut']} className="ms-3" />
        {option.submenu && <ChevronRight className="shrink-0" size={16} />}
      </button>

      <AnimatePresence>
        {isSubmenuOpen && (
          <SubMenu
            cancelCloseSubmenu={cancelCloseSubmenu}
            closeSubmenu={closeSubmenu}
            hideContextMenu={hideContextMenu}
            options={option.submenu}
            parentRef={itemRef}
            parentPath={path}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function ContextMenu() {
  const { menuState, hideContextMenu, menuRef, menuId } = useContextMenu();
  const { isVisible, x, y, maxHeight, options, anchor } = menuState;
  const iconSlot = hasIcons(options);
  const customOption = customOf(options);
  const CustomComponent = customOption?.customComponent;
  const [anchored, setAnchored] = useState<{
    id: number;
    left: number;
    top: number;
    origin: string;
    maxHeight: number;
  } | null>(null);

  useLayoutEffect(() => {
    const element = menuRef.current;
    if (!isVisible || !anchor || !element) return;
    setAnchored({ id: menuId, ...anchoredPosition(anchor, element.offsetWidth, element.offsetHeight) });
  }, [isVisible, anchor, menuId, menuRef]);

  const placed = anchor && anchored?.id === menuId ? anchored : null;
  const resolvedMaxHeight = anchor ? placed?.maxHeight : maxHeight;
  const style = anchor
    ? placed
      ? { top: placed.top, left: placed.left, transformOrigin: placed.origin }
      : { top: 0, left: 0, visibility: 'hidden' as const }
    : { top: y, left: x };

  return (
    <AnimatePresence>
      {isVisible && (
        <motion.div
          animate={{ opacity: 1, scale: 1 }}
          className="fixed z-50"
          exit={{ opacity: 0, scale: 0.95 }}
          initial={{ opacity: 0, scale: 0.95 }}
          key={menuId}
          onContextMenu={(e: any) => e.preventDefault()}
          ref={menuRef}
          style={style}
          transition={{ duration: 0.1, ease: 'easeOut' }}
        >
          <div
            className={clsx(
              'backdrop-blur-md rounded-lg shadow-xl overflow-y-auto',
              !CustomComponent && 'bg-surface/95 p-1.5 w-max min-w-64 max-w-[min(20rem,calc(100vw-1.5rem))]',
            )}
            style={resolvedMaxHeight ? { maxHeight: `${resolvedMaxHeight}px` } : undefined}
            role="menu"
          >
            {CustomComponent && customOption ? (
              <CustomComponent {...customOption.customProps} hideContextMenu={hideContextMenu} />
            ) : (
              options.map((option: any, index: number) => (
                <MenuItem
                  hideContextMenu={hideContextMenu}
                  key={index}
                  option={option}
                  path={[index]}
                  iconSlot={iconSlot}
                />
              ))
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function ContextMenuProvider({ children }: ContextMenuProviderProps) {
  const [menuState, setMenuState] = useState<any>({ isVisible: false, x: 0, y: 0, options: [] });
  const [activeSubmenu, setActiveSubmenu] = useState<number[] | null>(null);
  const [menuId, setMenuId] = useState<number>(0);
  const menuRef = useRef<any>(null);
  const submenuTimeoutRef = useRef<any>(null);

  const showContextMenu = useCallback((x: number, y: number, options: Array<Option>) => {
    const bounds = safeViewportBounds();
    const menuWidth = Math.min(320, bounds.maxWidth);
    const estimatedHeight =
      options.reduce((acc: number, opt: Option) => acc + (opt.type === OPTION_SEPARATOR ? 9 : 32), 0) + 12;
    const menuHeight = Math.min(estimatedHeight, bounds.maxHeight);
    const rawX = x + menuWidth > bounds.right ? bounds.right - menuWidth : x;
    const rawY = y + menuHeight > bounds.bottom ? bounds.bottom - menuHeight : y;
    const adjustedX = clamp(rawX, bounds.left, bounds.right - menuWidth);
    const adjustedY = clamp(rawY, bounds.top, bounds.bottom - menuHeight);

    setMenuState({ isVisible: true, x: adjustedX, y: adjustedY, maxHeight: bounds.maxHeight, options });
    setMenuId((id) => id + 1);
    setActiveSubmenu(null);
  }, []);

  const showMenuAt = useCallback((rect: DOMRect, options: Array<Option>, placement: MenuPlacement = 'below-start') => {
    setMenuState({ isVisible: true, x: 0, y: 0, options, anchor: { rect, placement } });
    setMenuId((id) => id + 1);
    setActiveSubmenu(null);
  }, []);

  const hideContextMenu = useCallback(() => {
    setMenuState((prev: any) => ({ ...prev, isVisible: false }));
    setActiveSubmenu(null);
  }, []);

  const openSubmenu = useCallback((path: number[] | null) => {
    clearTimeout(submenuTimeoutRef.current);
    setActiveSubmenu(path);
  }, []);

  const closeSubmenu = useCallback((path: number[]) => {
    submenuTimeoutRef.current = setTimeout(() => {
      setActiveSubmenu((currentActivePath) => {
        if (currentActivePath && currentActivePath.join('-').startsWith(path.join('-'))) {
          const parentPath = path.slice(0, -1);
          return parentPath.length > 0 ? parentPath : null;
        }
        return currentActivePath;
      });
    }, 200);
  }, []);

  const cancelCloseSubmenu = useCallback(() => {
    clearTimeout(submenuTimeoutRef.current);
  }, []);

  useEffect(() => {
    const isInsideMenu = (target: EventTarget | null) => {
      if (!(target instanceof Node)) return false;
      const menuElements = document.querySelectorAll('[role="menu"]');
      for (const menuEl of menuElements) {
        if (menuEl.contains(target)) {
          return true;
        }
      }
      return false;
    };

    const handleClickOutside = (event: MouseEvent) => {
      if (!isInsideMenu(event.target)) {
        hideContextMenu();
      }
    };

    const handleScroll = (event: Event) => {
      if (!isInsideMenu(event.target)) {
        hideContextMenu();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        hideContextMenu();
      }
    };

    if (menuState.isVisible) {
      document.addEventListener('mousedown', handleClickOutside);
      window.addEventListener('scroll', handleScroll, true);
      document.addEventListener('keydown', handleKeyDown);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('scroll', handleScroll, true);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuState.isVisible, hideContextMenu]);

  const value: any = {
    activeSubmenu,
    cancelCloseSubmenu,
    closeSubmenu,
    hideContextMenu,
    menuId,
    menuRef,
    menuState,
    openSubmenu,
    showContextMenu,
    showMenuAt,
  };

  return (
    <ContextMenuContext.Provider value={value}>
      {children}
      <ContextMenu />
    </ContextMenuContext.Provider>
  );
}
