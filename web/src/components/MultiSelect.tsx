import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";

/**
 * Compact multi-select: a button that opens a checkbox list.
 *
 * Keyboard: Enter / Space (or Arrow Down) on the button opens the list; Arrow Up / Down, Home and End
 * move between the options, Space ticks one, Escape closes and returns to the button. Clicking outside
 * or tabbing out also closes it.
 */
export function MultiSelect({
  label,
  options,
  value,
  onChange,
  placeholder = "All",
}: {
  label: string;
  options: string[];
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  // Set when the list is opened with Arrow Down: focus its first option once it is shown.
  const focusFirst = useRef(false);

  useEffect(() => {
    if (!open) return;
    if (focusFirst.current) menu.current?.querySelector<HTMLElement>('input[type="checkbox"]')?.focus();
    focusFirst.current = false;
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const toggle = (option: string) =>
    onChange(value.includes(option) ? value.filter((v) => v !== option) : [...value, option]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape" && open) {
      e.stopPropagation(); // do not also close a surrounding dialog
      setOpen(false);
      button.current?.focus();
      return;
    }
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step && e.key !== "Home" && e.key !== "End") return;
    if (!open) {
      if (step !== 1) return;
      focusFirst.current = true;
      setOpen(true);
    } else {
      const boxes = [...(menu.current?.querySelectorAll<HTMLElement>('input[type="checkbox"]') ?? [])];
      const at = boxes.indexOf(e.target as HTMLElement);
      const last = boxes.length - 1;
      // From the button or All / None, Arrow Down enters at the first option and Arrow Up at the last.
      const next = e.key === "Home" ? 0 : e.key === "End" ? last : at < 0 ? (step > 0 ? 0 : last) : at + step;
      boxes[Math.max(0, Math.min(next, last))]?.focus();
    }
    e.preventDefault();
  }

  // Focus moved to another control (Tab or a click on one): close. Focus dropping to the page keeps the
  // list open, as happens while an option's label is being clicked.
  function onBlur(e: FocusEvent<HTMLDivElement>) {
    if (e.relatedTarget instanceof Node && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
  }

  const summary = value.length === 0 ? placeholder : value.length <= 2 ? value.join(", ") : `${value.length} selected`;

  return (
    <div className="multi-select" ref={box} onKeyDown={onKeyDown} onBlur={onBlur}>
      <span className="ms-label" id={`${id}-label`}>
        {label}
      </span>
      <button
        ref={button}
        type="button"
        id={`${id}-button`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={`${id}-menu`}
        aria-labelledby={`${id}-label ${id}-button`}
        onClick={() => setOpen(!open)}
      >
        <span className="ms-summary">{summary}</span> <span aria-hidden>▾</span>
      </button>
      <div className="ms-menu" id={`${id}-menu`} ref={menu} role="dialog" aria-labelledby={`${id}-label`} hidden={!open}>
        <div className="ms-actions">
          <button type="button" onClick={() => onChange(options)}>
            All
          </button>
          <button type="button" onClick={() => onChange([])}>
            None
          </button>
        </div>
        <div role="group" aria-labelledby={`${id}-label`}>
          {options.map((o) => (
            <label key={o} className="ms-option">
              <input type="checkbox" checked={value.includes(o)} onChange={() => toggle(o)} />
              {o}
            </label>
          ))}
        </div>
      </div>
    </div>
  );
}
