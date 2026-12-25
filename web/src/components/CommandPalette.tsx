import { useEffect, useRef, useState } from 'react';
import { cx, Icon, Overlay } from '../daylight/ui';

export interface Command {
  id: string;
  label: string;
  run: () => void;
}

interface CommandPaletteProps {
  commands: Command[]
  onClose: () => void
}

export function CommandPalette({ commands, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState('')
  const [highlightIndex, setHighlightIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const filtered = commands.filter((cmd) =>
    cmd.label.toLowerCase().includes(query.toLowerCase()),
  )

  // Autofocus the search input when palette opens
  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  function runHighlighted() {
    const target = filtered[highlightIndex] ?? filtered[0]
    if (target) {
      target.run()
      onClose()
    }
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHighlightIndex((i) => Math.min(i + 1, filtered.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHighlightIndex((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      runHighlighted()
    }
  }

  return (
    <Overlay kind="dialog" label="Command palette" onClose={onClose} className="palette">
      <div onKeyDown={handleKeyDown}>
        <div className="dl-search">
          <Icon name="search" />
          <input
            ref={inputRef}
            className="dl-input"
            aria-label="Command palette search"
            placeholder="Type a command"
            value={query}
            onChange={(e) => {
              // Reset highlight when the filter changes
              setQuery(e.target.value)
              setHighlightIndex(0)
            }}
          />
        </div>
        <div className="dl-menu keymenu" role="listbox" aria-label="Commands">
          {filtered.length === 0 && <p className="dl-muted">No commands match</p>}
          {filtered.map((cmd, idx) => (
            <button
              key={cmd.id}
              type="button"
              role="option"
              aria-selected={idx === highlightIndex}
              className={cx(idx === highlightIndex && 'is-hover')}
              onClick={() => {
                cmd.run()
                onClose()
              }}
              onMouseEnter={() => setHighlightIndex(idx)}
            >
              {cmd.label}
            </button>
          ))}
        </div>
      </div>
    </Overlay>
  )
}
