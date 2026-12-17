// The code-colouring parts used by the Notes editor expect a shared "Prism" name to exist
// before they run. Vite 8 no longer sets it up first, so we set it here (imported first in Notes).
import Prism from 'prismjs';

globalThis.Prism = Prism;
