const BLOCK_TEXT_ENABLED_KEY = 'wwh:experimental-block-text';

const COMMANDS = {
    event_whenflagclicked: {label: '当绿旗被点击', kind: 'hat'},
    motion_movesteps: {label: '移动', field: 'STEPS', suffix: ' 步'},
    motion_turnright: {label: '右转', field: 'DEGREES', suffix: ' 度'},
    motion_turnleft: {label: '左转', field: 'DEGREES', suffix: ' 度'},
    control_repeat: {label: '重复执行', field: 'TIMES', suffix: ' 次', input: 'SUBSTACK'}
};

const isEnabled = () => {
    try {
        return localStorage.getItem(BLOCK_TEXT_ENABLED_KEY) === 'true';
    } catch (e) {
        return false;
    }
};

const getLiteral = (block, name, fallback) => {
    const input = block.getInput(name);
    if (!input || !input.connection || !input.connection.targetBlock()) return fallback;
    const valueBlock = input.connection.targetBlock();
    if (valueBlock.type !== 'math_number') {
        throw new Error(`暂不支持输入“${name}”中的积木 ${valueBlock.type}`);
    }
    return valueBlock.getFieldValue('NUM');
};

const serializeBlock = (block, depth, output) => {
    const command = COMMANDS[block.type];
    if (!command) {
        throw new Error(`暂不支持导出积木：${block.type}。目前仅支持绿旗、移动、左右转向和重复执行。`);
    }
    const indent = '    '.repeat(depth);
    if (command.kind === 'hat') {
        output.push(`${indent}${command.label}`);
    } else {
        const value = getLiteral(block, command.field, '10');
        output.push(`${indent}${command.label} ${value}${command.suffix}`);
    }
    if (command.input) {
        const child = block.getInputTargetBlock(command.input);
        if (child) {
            let current = child;
            while (current) {
                serializeBlock(current, depth + 1, output);
                current = current.getNextBlock();
            }
        }
    }
};

const exportStack = block => {
    const top = block.getTopStackBlock ? block.getTopStackBlock() : block;
    const lines = [];
    let current = top;
    while (current) {
        serializeBlock(current, 0, lines);
        current = current.getNextBlock();
    }
    return lines.join('\n');
};

const parseText = source => {
    const lines = source.replace(/\r/g, '').split('\n').filter(line => line.trim());
    if (!lines.length) throw new Error('请输入积木文本。');
    const roots = [];
    const stack = [];
    lines.forEach((line, index) => {
        const leading = line.match(/^ */)[0].length;
        if (leading % 4 !== 0 || line.slice(leading).startsWith('\t')) {
            throw new Error(`第 ${index + 1} 行缩进必须是 4 个空格的整数倍。`);
        }
        const depth = leading / 4;
        const content = line.trim();
        let node;
        if (content === '当绿旗被点击') {
            node = {type: 'event_whenflagclicked'};
        } else {
            const match = content.match(/^(移动|右转|左转|重复执行)\s+(-?\d+(?:\.\d+)?)\s*(步|度|次)$/);
            if (!match) throw new Error(`第 ${index + 1} 行无法识别：${content}`);
            const [, label, value, unit] = match;
            const definitions = {
                '移动': ['motion_movesteps', 'STEPS', '步'],
                '右转': ['motion_turnright', 'DEGREES', '度'],
                '左转': ['motion_turnleft', 'DEGREES', '度'],
                '重复执行': ['control_repeat', 'TIMES', '次']
            };
            const [type, field, expectedUnit] = definitions[label];
            if (unit !== expectedUnit) throw new Error(`第 ${index + 1} 行单位错误。`);
            node = {type, field, value};
        }
        if (depth > stack.length) throw new Error(`第 ${index + 1} 行缩进层级不连续。`);
        if (depth === 0) roots.push(node);
        else {
            const parent = stack[depth - 1];
            if (!parent || parent.type !== 'control_repeat') {
                throw new Error(`第 ${index + 1} 行不能嵌套在此积木下。`);
            }
            parent.children = parent.children || [];
            parent.children.push(node);
        }
        stack.length = depth;
        stack.push(node);
    });
    if (roots.length > 1) throw new Error('当前版本一次只支持导入一个顶层积木栈。');
    if (roots[0].type !== 'event_whenflagclicked') {
        throw new Error('积木栈必须以“当绿旗被点击”事件积木开头。');
    }
    return roots;
};

const createBlock = (ScratchBlocks, workspace, node) => {
    const block = workspace.newBlock(node.type);
    block.initSvg();
    block.render();
    if (node.field) block.setFieldValue(String(node.value), node.field);
    if (node.type === 'control_repeat' && node.children) {
        let previous = null;
        node.children.forEach(childNode => {
            const child = createBlock(ScratchBlocks, workspace, childNode);
            if (previous) previous.nextConnection.connect(child.previousConnection);
            else block.getInput('SUBSTACK').connection.connect(child.previousConnection);
            previous = child;
        });
    }
    return block;
};

const importToWorkspace = (ScratchBlocks, workspace, roots) => {
    ScratchBlocks.Events.setGroup(true);
    try {
        roots.forEach(root => {
            const block = createBlock(ScratchBlocks, workspace, root);
            block.moveBy(40, 40);
        });
    } finally {
        ScratchBlocks.Events.setGroup(false);
    }
};

const installBlockTextTools = (ScratchBlocks, workspace, vm) => {
    const runImport = () => {
        const source = window.prompt('粘贴积木文本：');
        if (source === null) return;
        let parsed;
        try {
            parsed = parseText(source);
            window.alert('检查通过：1 组积木栈。');
        } catch (error) {
            window.alert(`检查失败：${error.message}`);
            return;
        }
        if (window.confirm('导入到当前角色？')) {
            try {
                importToWorkspace(ScratchBlocks, workspace, parsed);
                vm.refreshWorkspace();
            } catch (error) {
                window.alert(`导入失败：${error.message}`);
            }
        }
    };
    window.__wwhBlockTextTools = {
        import: runImport,
        exportAll: () => {
            const roots = workspace.getTopBlocks(true).filter(block => block.type === 'event_whenflagclicked');
            if (!roots.length) return window.alert('当前角色没有可导出的绿旗积木栈。');
            try {
                const text = roots.map(exportStack).join('\n\n');
                window.prompt('当前角色积木文本（复制文本）：', text);
            } catch (error) {
                window.alert(`导出失败：${error.message}`);
            }
        }
    };

    if (ScratchBlocks.BlockSvg && ScratchBlocks.BlockSvg.prototype) {
        const prototype = ScratchBlocks.BlockSvg.prototype;
        if (!prototype.__wwhBlockTextPatched) {
            const original = prototype.showContextMenu_;
            prototype.showContextMenu_ = function (...args) {
                const block = this;
                const contextMenu = ScratchBlocks.ContextMenu;
                const originalShow = contextMenu.show;
                if (isEnabled()) {
                    contextMenu.show = function (event, options, rtl) {
                        options.push({
                            text: '导出积木为文本',
                            enabled: true,
                            callback: () => {
                                try {
                                    window.prompt('积木文本（复制文本）：', exportStack(block));
                                } catch (error) {
                                    window.alert(`导出失败：${error.message}`);
                                }
                            }
                        });
                        return originalShow.call(this, event, options, rtl);
                    };
                }
                try {
                    return original.apply(this, args);
                } finally {
                    contextMenu.show = originalShow;
                }
            };
            prototype.__wwhBlockTextPatched = true;
        }
    }
};

export {
    BLOCK_TEXT_ENABLED_KEY,
    installBlockTextTools
};
