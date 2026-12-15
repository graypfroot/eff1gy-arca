import { ConsoleSaves, type LinkTarget } from "../eff1gy/src/components/ConsoleSaves";
import { EmuSaves } from "../eff1gy/src/components/EmuSaves";
import { Icon } from "../eff1gy/src/components/Icon";

interface Props {
  onFile: () => void;
  onLink: (target: LinkTarget) => void;
  onEmu: (path: string) => void;
  onClose: () => void;
}

export function OpenDialog({ onFile, onLink, onEmu, onClose }: Props) {
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog open-dialog">
        <div className="open-head">
          <h2>Open a save</h2>
          <button className="btn" onClick={onFile}><Icon name="folder" size={15} /> Pick a file…</button>
        </div>
        <div className="open-lists">
          <ConsoleSaves onOpen={onLink} />
          <EmuSaves onOpen={(path) => onEmu(path)} />
        </div>
        <button className="btn ghost sm" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
