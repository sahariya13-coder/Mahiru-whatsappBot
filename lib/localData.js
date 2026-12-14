'use strict';
// Runtime data files that are also tracked in git (data/userGroupData.json,
// data/antibot.json) get overwritten by the repo copy on every deploy pull,
// wiping Group Toggles set on the host (Msk 2026-12-14: toggles turned OFF
// came back ON after the night deploy). Keep the live copy in an untracked
// sibling (<name>.local.json, gitignored): first access copies the tracked
// file over, after that only the local copy is read/written.
const fs = require('fs');
const path = require('path');

function resolveLocalDataFile(trackedAbsPath) {
    // Per-bot isolation: sub-bot nijer slot-er folder-e data rakhbe,
    // main-er file copy-o hobe na (data milbe na).
    try {
        const scope = require('./botScope');
        if (scope.isSubScope()) {
            return scope.scopedDataPath(path.basename(String(trackedAbsPath)).replace(/\.json$/i, '.local.json'));
        }
    } catch {}
    const local = String(trackedAbsPath).replace(/\.json$/i, '.local.json');
    try {
        if (!fs.existsSync(local) && fs.existsSync(trackedAbsPath)) {
            fs.mkdirSync(path.dirname(local), { recursive: true });
            fs.copyFileSync(trackedAbsPath, local);
        }
    } catch (e) {
        console.warn('[LOCAL DATA] migrate failed:', path.basename(trackedAbsPath), e.message);
    }
    return local;
}

module.exports = { resolveLocalDataFile };
