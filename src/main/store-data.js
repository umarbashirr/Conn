'use strict';
/* Where the Microsoft Store copy keeps its data.
 *
 * Windows sends what a packaged app writes to AppData\Roaming into a folder of
 * the package's own, and shows it under the old name to that app alone. Agents
 * and terminals Conn starts are outside of that, so a path under
 * AppData\Roaming\conn (the node shim, for one) names nothing there. This is
 * the same folder by its real name, which everyone sees.
 *
 * Null when the program is not running from an installed package. */
const path = require('path').win32;

// ...\WindowsApps\<name>_<version>_<arch>_<resource>_<publisher>\app\conn.exe
const PACKAGE = /\\([^\\_]+)_[^\\_]+_[^\\_]+_[^\\_]*_([a-z0-9]{13})\\/i;

function storeDataDir(execPath, localAppData) {
  const at = PACKAGE.exec(String(execPath || ''));
  if (!at || !localAppData) return null;
  return path.join(localAppData, 'Packages', `${at[1]}_${at[2]}`, 'LocalCache', 'Roaming', 'conn');
}

module.exports = { storeDataDir };
