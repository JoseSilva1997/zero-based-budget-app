/* ============================================================
   A budget group's icon, shown before its name, and the picker that sets it:
   a short set of lucide icons in one of a few colours.
   ============================================================ */
import { useCallback, useRef, useState } from 'react';
import {
  Baby, Bike, BookOpen, Briefcase, Bus, Car, Coffee, CreditCard, Droplet, Dumbbell, Film, Flame, Fuel,
  Gamepad2, Gift, GraduationCap, Heart, HeartPulse, House, Landmark, Layers, Music, PawPrint, PiggyBank, Pill,
  Plane, Shapes, Shirt, ShieldCheck, ShoppingBag, ShoppingCart, Smartphone, Sofa, Sparkles, TreePalm,
  Umbrella, Utensils, Wallet, Wifi, Wrench, Zap,
} from 'lucide-react';
import { AnchoredMenu } from './ui/index.js';
import { cx } from './lib/index.js';

/* Named one by one so the bundle carries these and not the whole library. The
   keys are what the database stores. */
const ICONS = {
  house: House, sofa: Sofa, wrench: Wrench, zap: Zap, droplet: Droplet, flame: Flame, wifi: Wifi,
  smartphone: Smartphone, "shopping-cart": ShoppingCart, "shopping-bag": ShoppingBag, utensils: Utensils,
  coffee: Coffee, shirt: Shirt, car: Car, fuel: Fuel, bus: Bus, bike: Bike, plane: Plane,
  "tree-palm": TreePalm, umbrella: Umbrella, heart: Heart, "heart-pulse": HeartPulse, pill: Pill,
  dumbbell: Dumbbell, baby: Baby, "paw-print": PawPrint, "graduation-cap": GraduationCap,
  "book-open": BookOpen, briefcase: Briefcase, "piggy-bank": PiggyBank, wallet: Wallet,
  "credit-card": CreditCard, landmark: Landmark, "shield-check": ShieldCheck, gift: Gift,
  "gamepad-2": Gamepad2, music: Music, film: Film, sparkles: Sparkles, layers: Layers,
};

const COLORS = [
  ["#a78bfa", "Purple"], ["#38bdf8", "Blue"], ["#22c55e", "Green"],
  ["#e0b84a", "Gold"], ["#f0894e", "Orange"], ["#ec4899", "Pink"],
  ["#818cf8", "Indigo"], ["#2dd4bf", "Teal"], ["#a3e635", "Lime"],
  ["#facc15", "Yellow"], ["#f87171", "Red"], ["#94a3b8", "Slate"],
];

const label = (key) => key.replace(/-\d+$/, "").replace(/-/g, " ");

function GroupIconPicker({ group, onChange }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef(null);
  const close = useCallback(() => setOpen(false), []);
  const Icon = ICONS[group.icon];
  const color = group.iconColor || COLORS[0][0];
  return (
    <>
      <button ref={anchor} type="button" className={cx("icon-btn group-icon-btn", !Icon && "is-empty")}
        aria-label={`Icon for ${group.name}`} aria-expanded={open} title="Choose an icon"
        style={Icon ? { color, background: `color-mix(in srgb, ${color} 16%, transparent)` } : undefined}
        onClick={() => setOpen((o) => !o)}>
        {Icon ? <Icon size={18} /> : <Shapes size={16} />}
      </button>
      {open && (
        <AnchoredMenu anchorRef={anchor} className="group-icon-menu" label={`Icon for ${group.name}`} onClose={close}>
          {(done) => (
            <>
              <div className="group-icon-colors" role="group" aria-label="Colour">
                {COLORS.map(([hex, name]) => (
                  <button key={hex} type="button" className={cx("group-icon-color", color === hex && "is-on")}
                    style={{ background: hex }} aria-label={name} title={name} aria-pressed={color === hex}
                    onClick={() => onChange({ iconColor: hex })} />
                ))}
              </div>
              <div className="group-icon-grid" role="group" aria-label="Icon">
                {Object.entries(ICONS).map(([key, Choice], i) => (
                  <button key={key} type="button" className={cx("icon-btn group-icon-choice", group.icon === key && "is-on")}
                    autoFocus={i === 0} aria-label={label(key)} title={label(key)} aria-pressed={group.icon === key}
                    onClick={() => onChange({ icon: key, iconColor: color })}>
                    <Choice size={18} color={color} />
                  </button>
                ))}
              </div>
              {Icon && (
                <button type="button" className="move-menu-item" onClick={() => { done(); onChange({ icon: null, iconColor: null }); }}>
                  Remove icon
                </button>
              )}
            </>
          )}
        </AnchoredMenu>
      )}
    </>
  );
}

export { GroupIconPicker };
