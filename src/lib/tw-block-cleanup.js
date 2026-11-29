const BLOCK_CLEANUP_ENABLED_KEY = 'wwh:experimental-clean-unused-blocks';

const isEnabled = () => {
    try {
        return localStorage.getItem(BLOCK_CLEANUP_ENABLED_KEY) === 'true';
    } catch (e) {
        return false;
    }
};

const getUnwantedTopBlocks = workspace => workspace.getTopBlocks(true).filter(block => {
    // A hat block has a next connection, but no previous or output connection.
    const isHat = !block.previousConnection && Boolean(block.nextConnection) && !block.outputConnection;
    return !isHat || !block.getNextBlock();
});

const cleanupWorkspace = (ScratchBlocks, workspace) => {
    const blocks = getUnwantedTopBlocks(workspace);
    if (!blocks.length) return;

    const blockCount = blocks.reduce((total, block) =>
        total + block.getDescendants(false).filter(descendant => !descendant.isShadow()).length, 0);
    const message = `将删除 ${blocks.length} 组多余积木，共 ${blockCount} 个积木。此操作可以撤销，确定继续吗？`;

    ScratchBlocks.confirm(message, confirmed => {
        if (!confirmed) return;

        ScratchBlocks.Events.setGroup(true);
        try {
            blocks.forEach(block => {
                if (block.workspace === workspace) {
                    block.dispose(false);
                }
            });
        } finally {
            ScratchBlocks.Events.setGroup(false);
        }
    });
};

const installBlockCleanupMenu = (ScratchBlocks, workspace) => {
    const originalShowContextMenu = workspace.showContextMenu_;
    workspace.showContextMenu_ = function (event) {
        const contextMenu = ScratchBlocks.ContextMenu;
        const originalShow = contextMenu.show;
        if (isEnabled()) {
            contextMenu.show = function (menuEvent, options, rtl) {
                const cleanupIndex = options.findIndex(option =>
                    option.text === ScratchBlocks.Msg.CLEAN_UP);
                if (cleanupIndex !== -1) {
                    const candidates = getUnwantedTopBlocks(workspace);
                    if (candidates.length) {
                        options.splice(cleanupIndex + 1, 0, {
                            text: `清理多余积木（${candidates.length} 组）`,
                            enabled: true,
                            callback: () => cleanupWorkspace(ScratchBlocks, workspace)
                        });
                    }
                }
                return originalShow.call(this, menuEvent, options, rtl);
            };
        }
        try {
            return originalShowContextMenu.call(this, event);
        } finally {
            contextMenu.show = originalShow;
        }
    };
};

export {
    BLOCK_CLEANUP_ENABLED_KEY,
    installBlockCleanupMenu
};
