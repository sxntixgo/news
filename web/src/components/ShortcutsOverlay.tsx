import { Icon, Overlay } from '../daylight/ui';
import { SHORTCUTS } from '../keyboard';

/** The list of shortcuts, on `?` and from Settings. */
export function ShortcutsOverlay({ onClose }: { onClose: () => void }) {
  return (
    <Overlay kind="dialog" label="Keyboard shortcuts" onClose={onClose} width={660}>
      <div className="subhead">
        <h2>Keyboard shortcuts</h2>
        <button type="button" className="dl-iconbtn" data-autofocus aria-label="Close" onClick={onClose}><Icon name="close" /></button>
      </div>
      <div className="shortcuts">
        {SHORTCUTS.map((g) => (
          <section key={g.title}>
            <h3>{g.title}</h3>
            <dl>
              {g.keys.map(([keys, what]) => (
                <div key={what}><dt>{keys.map((k) => <kbd key={k}>{k}</kbd>)}</dt><dd>{what}</dd></div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Overlay>
  );
}
