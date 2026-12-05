import {parseTWScript, renderTWScript} from './twscript';
const BLOCK_TEXT_ENABLED_KEY = 'wwh:experimental-block-text';
const BLOCK_TEXT_FORMAT = 'wwh.twscript';
const BLOCK_TEXT_HEADER = 'TWScript/3';
const JSON_BLOCK_TEXT_HEADER = 'TWScript/2';
const LEGACY_BLOCK_TEXT_HEADER = 'TWScript/1';
const BLOCK_TEXT_DATA_MARKER = '---TWScript-DATA---';

const clone = value => JSON.parse(JSON.stringify(value));

const getRootBlock = block => {
    if (block && typeof block.getRootBlock === 'function') return block.getRootBlock();
    if (block && typeof block.getTopStackBlock === 'function') return block.getTopStackBlock();
    return block;
};

const getBlockModels = (roots, vm) => {
    const target = vm.editingTarget;
    if (!target || !target.blocks || !target.blocks._blocks) {
        throw new Error('当前角色的积木数据暂不可用。');
    }

    const ids = new Set();
    const pending = roots.map(root => {
        const topBlock = getRootBlock(root);
        return topBlock && topBlock.id;
    }).filter(Boolean);
    const models = [];

    while (pending.length) {
        const id = pending.pop();
        if (ids.has(id)) continue;
        const model = target.blocks._blocks[id];
        if (!model) {
            throw new Error('积木连接引用了当前角色中不存在的积木：' + id);
        }
        ids.add(id);
        models.push(clone(model));

        if (typeof model.next === 'string') pending.push(model.next);
        Object.keys(model.inputs || {}).forEach(inputName => {
            const input = model.inputs[inputName];
            if (!input || typeof input !== 'object') return;
            if (typeof input.block === 'string') pending.push(input.block);
            if (typeof input.shadow === 'string') pending.push(input.shadow);
        });
    }

    if (!models.length) throw new Error('没有找到可导出的积木。');
    if (models.length > 50000) throw new Error('积木数量超过 50000，无法导出。');
    return models;
};

const getUsedExtensions = (blocks, extensions) => {
    const used = [];
    const ids = new Set();
    blocks.forEach(block => {
        const opcode = block && block.opcode;
        if (!opcode) return;
        extensions.forEach(extension => {
            if (opcode.indexOf(extension.id + '_') === 0 && !ids.has(extension.id)) {
                ids.add(extension.id);
                used.push(extension);
            }
        });
    });
    return used;
};

const getExtensionSourceMetadata = (extension, vm) => {
    const manager = vm.extensionManager;
    let url = extension.url || null;
    if (manager && manager._loadedExtensions && manager.workerURLs) {
        const serviceName = manager._loadedExtensions.get(extension.id);
        const workerId = serviceName ? Number(serviceName.split('.')[1]) : NaN;
        if (Number.isFinite(workerId) && typeof manager.workerURLs[workerId] === 'string') {
            url = manager.workerURLs[workerId];
        }
    }
    return Object.assign({}, extension, {
        url,
        builtin: Boolean(extension.builtin && !url)
    });
};

const assertPortableExtensions = async (blocks, vm) => {
    const extensions = (await vm.getLoadedExtensions())
        .map(extension => getExtensionSourceMetadata(extension, vm));
    const unsafe = getUsedExtensions(blocks, extensions).filter(extension => {
        if (extension.builtin) return false;
        return !extension.url || !/^https?:\/\//i.test(extension.url);
    });
    if (unsafe.length) {
        const names = unsafe.map(extension => {
            const source = extension.url || '来源不明';
            return extension.name + '（' + extension.id + '，' + source + '）';
        });
        throw new Error(
            '包含通过本地文本、文件或其他非网页地址加载的扩展积木，无法导出：' +
            names.join('、') + '。请先移除这些积木或改用可公开访问的 HTTP(S) 扩展。'
        );
    }
};

const collectVariables = (blocks, vm) => {
    const target = vm.editingTarget;
    const stage = vm.runtime.getTargetForStage();
    const references = new Set();

    blocks.forEach(block => {
        Object.keys(block.fields || {}).forEach(fieldName => {
            const field = block.fields[fieldName];
            if (field && field.id &&
                (field.variableType || ['VARIABLE', 'LIST', 'BROADCAST_OPTION'].indexOf(field.name) !== -1)) {
                references.add(field.id);
            }
        });
    });

    const variables = [];
    references.forEach(id => {
        const local = target.variables && target.variables[id];
        const global = stage.variables && stage.variables[id];
        const variable = local || global;
        if (!variable) return;
        variables.push({
            id: variable.id,
            name: variable.name,
            type: variable.type,
            value: clone(variable.value),
            isCloud: Boolean(variable.isCloud),
            scope: local ? 'local' : 'global'
        });
    });
    return variables;
};

const collectBlockComments = (blocks, vm) => {
    const target = vm.editingTarget;
    const blockIds = new Set(blocks.map(block => block.id));
    const commentIds = new Set(blocks.map(block => block.comment).filter(Boolean));
    const comments = [];
    commentIds.forEach(id => {
        const comment = target.comments && target.comments[id];
        if (!comment || !blockIds.has(comment.blockId)) return;
        comments.push({
            id: comment.id,
            blockId: comment.blockId,
            text: comment.text,
            x: comment.x,
            y: comment.y,
            width: comment.width,
            height: comment.height,
            minimized: Boolean(comment.minimized)
        });
    });
    return comments;
};


const getBlockInputChild = (block, name, blockById) => {
    const input = block.inputs && block.inputs[name];
    if (!input) return null;
    const ids = Array.isArray(input) ? input.slice(1) : [input.block, input.shadow];
    for (const id of ids) {
        if (typeof id === 'string' && blockById[id]) return blockById[id];
    }
    return null;
};
const getBlockInputValue = (block, name, blockById) => {
    const child = getBlockInputChild(block, name, blockById);
    if (!child) return '';
    const fields = Object.values(child.fields || {});
    return fields.length ? String(fields[0].value) : '';
};
const renderReadableStacks = (rootIds, blocks) => {
    const byId = Object.create(null);
    blocks.forEach(block => { byId[block.id] = block; });
    const lines = [];
    const visited = new Set();
    const value = (block, name) => getBlockInputValue(block, name, byId);
    const field = (block, name) => {
        const item = block.fields && block.fields[name];
        return item && item.value !== undefined ? String(item.value) : '';
    };
    const quote = text => JSON.stringify(String(text));
    const format = block => {
        const op = block.opcode;
        const templates = {
            event_whenflagclicked: () => '当绿旗被点击',
            event_whenkeypressed: () => '当按下 ' + field(block, 'KEY_OPTION') + ' 键',
            event_whenthisspriteclicked: () => '当角色被点击',
            motion_movesteps: () => '移动 ' + value(block, 'STEPS') + ' 步',
            motion_turnright: () => '右转 ' + value(block, 'DEGREES') + ' 度',
            motion_turnleft: () => '左转 ' + value(block, 'DEGREES') + ' 度',
            motion_gotoxy: () => '移动到 x: ' + value(block, 'X') + ' y: ' + value(block, 'Y'),
            looks_say: () => '说 ' + quote(value(block, 'MESSAGE')),
            looks_think: () => '思考 ' + quote(value(block, 'MESSAGE')),
            control_repeat: () => '重复执行 ' + value(block, 'TIMES') + ' 次',
            control_forever: () => '重复执行直到停止',
            control_if: () => '如果 ' + value(block, 'CONDITION') + ' 那么',
            control_if_else: () => '如果 ' + value(block, 'CONDITION') + ' 那么，否则',
            control_wait: () => '等待 ' + value(block, 'DURATION') + ' 秒',
            data_setvariableto: () => '将变量 [' + field(block, 'VARIABLE') + '] 设为 ' + value(block, 'VALUE'),
            data_changevariableby: () => '将变量 [' + field(block, 'VARIABLE') + '] 增加 ' + value(block, 'VALUE')
        };
        if (templates[op]) return templates[op]();
        const fields = Object.keys(block.fields || {}).map(name =>
            name + '=' + quote(block.fields[name].value)
        );
        return '积木 ' + quote(op) + (fields.length ? '（' + fields.join('，') + '）' : '');
    };
    const render = (id, depth) => {
        while (id && byId[id] && !visited.has(id)) {
            const block = byId[id];
            visited.add(id);
            lines.push('    '.repeat(depth) + format(block));
            Object.keys(block.inputs || {}).filter(name => /^SUBSTACK/.test(name)).forEach(name => {
                const child = getBlockInputChild(block, name, byId);
                if (child) render(child.id, depth + 1);
            });
            id = block.next;
        }
    };
    rootIds.forEach((id, index) => {
        if (index) lines.push('');
        render(id, 0);
    });
    return lines.join('\n');
};

const buildBlockText = async (roots, vm) => {
    const blocks = getBlockModels(roots, vm);
    await assertPortableExtensions(blocks, vm);

    const exported = vm.exportStandaloneBlocks(blocks);
    const payloadBlocks = Array.isArray(exported) ? exported : exported.blocks;
    const extensionURLs = Array.isArray(exported) ? {} : (exported.extensionURLs || {});
    const document = {
        format: BLOCK_TEXT_FORMAT,
        version: 1,
        sourceTargetId: vm.editingTarget.id,
        rootIds: roots.map(root => getRootBlock(root).id).filter(Boolean),
        blocks: payloadBlocks,
        extensionURLs,
        variables: collectVariables(payloadBlocks, vm),
        comments: collectBlockComments(payloadBlocks, vm)
    };

    const text = await renderTWScript(document, vm);
    if (text.length > 5 * 1024 * 1024) {
        throw new Error('导出的积木文本超过 5 MB，已停止导出。');
    }
    return text;
};

const parseBlockText = (source, ScratchBlocks, vm) => {
    if (typeof source !== 'string' || !source.trim()) {
        throw new Error('请先粘贴积木文本。');
    }
    if (source.length > 5 * 1024 * 1024) {
        throw new Error('积木文本超过 5 MB，已停止检查。');
    }
    const lines = source.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
    const header = lines[0].trim();
    let jsonLines;
    if (header === BLOCK_TEXT_HEADER) {
        try {
            return parseTWScript(source, ScratchBlocks, vm);
        } catch (error) {
            throw new Error('TWScript/3：' + (error.message || String(error)));
        }
    } else if (header === JSON_BLOCK_TEXT_HEADER) {
        const marker = lines.indexOf(BLOCK_TEXT_DATA_MARKER);
        if (marker < 0) throw new Error('中文积木文本缺少数据区，无法还原积木。');
        jsonLines = lines.slice(marker + 1);
    } else if (header === LEGACY_BLOCK_TEXT_HEADER) {
        jsonLines = lines.slice(1);
    } else {
        throw new Error('文本格式不正确。首行必须是 ' + BLOCK_TEXT_HEADER + '。');
    }
    let document;
    try {
        document = JSON.parse(jsonLines.join('\n'));
    } catch (error) {
        throw new Error('文本内容不是有效的 TWScript：' + error.message);
    }

    if (!document || document.format !== BLOCK_TEXT_FORMAT || document.version !== 1) {
        throw new Error('不支持此积木文本格式或版本。');
    }
    if (!Array.isArray(document.blocks) || !document.blocks.length) {
        throw new Error('文本中没有积木。');
    }
    if (document.blocks.length > 50000) {
        throw new Error('积木数量超过 50000，已停止检查。');
    }
    if (!Array.isArray(document.rootIds) || !document.rootIds.length) {
        throw new Error('文本中没有顶层积木栈。');
    }
    if (document.rootIds.length > document.blocks.length) {
        throw new Error('顶层积木栈数量不可能大于积木总数。');
    }
    if (!Array.isArray(document.variables)) document.variables = [];
    if (!Array.isArray(document.comments)) document.comments = [];
    if (!document.extensionURLs || typeof document.extensionURLs !== 'object' ||
        Array.isArray(document.extensionURLs)) {
        document.extensionURLs = Object.create(null);
    } else {
        const safeURLs = Object.create(null);
        Object.keys(document.extensionURLs).forEach(id => {
            const url = document.extensionURLs[id];
            if (!/^[a-z0-9_-]+$/i.test(id) || typeof url !== 'string' || url.length > 2048) {
                throw new Error('扩展来源信息无效：' + id);
            }
            safeURLs[id] = url;
        });
        document.extensionURLs = safeURLs;
    }
    return document;
};

const getInputReferences = descriptor => {
    if (typeof descriptor === 'string') return [descriptor];
    if (!descriptor || typeof descriptor !== 'object') return [];
    if (Array.isArray(descriptor)) {
        return descriptor.slice(1).filter(value => typeof value === 'string');
    }
    return [descriptor.block, descriptor.shadow].filter(value => typeof value === 'string');
};

const getExtensionIdForOpcode = (opcode, loadedExtensions, extensionURLs, builtinIds) => {
    const candidates = loadedExtensions.map(extension => extension.id)
        .concat(Object.keys(extensionURLs || {}), builtinIds || [])
        .filter((id, index, all) => id && all.indexOf(id) === index)
        .sort((a, b) => b.length - a.length);
    const match = candidates.find(id => opcode.indexOf(id + '_') === 0);
    if (match) return match;
    const separator = opcode.indexOf('_');
    return separator > 0 ? opcode.slice(0, separator) : null;
};

const CORE_BLOCK_PREFIXES = [
    'argument', 'colour', 'control', 'data', 'event', 'looks',
    'math', 'motion', 'operator', 'procedures', 'sensing', 'sound'
];

const isCoreOpcode = opcode => CORE_BLOCK_PREFIXES.some(prefix =>
    opcode.indexOf(prefix + '_') === 0
);

const isBuiltinExtension = (vm, id) => {
    try {
        return Boolean(vm.extensionManager && vm.extensionManager.isBuiltinExtension(id));
    } catch (error) {
        return false;
    }
};

const validateBlockText = async (source, ScratchBlocks, vm) => {
    let document;
    try {
        document = parseBlockText(source, ScratchBlocks, vm);
    } catch (error) {
        return {ok: false, errors: [error.message], missingExtensions: [], stackCount: 0};
    }

    const errors = [];
    const missingExtensions = [];
    const loadedExtensions = (await vm.getLoadedExtensions())
        .map(extension => getExtensionSourceMetadata(extension, vm));
    const loadedById = Object.create(null);
    loadedExtensions.forEach(extension => {
        loadedById[extension.id] = extension;
    });
    const builtinIds = vm.extensionManager && vm.extensionManager.builtinExtensions ?
        Object.keys(vm.extensionManager.builtinExtensions) : [];

    const blockById = Object.create(null);
    document.blocks.forEach(block => {
        if (!block || typeof block.id !== 'string' || typeof block.opcode !== 'string') {
            errors.push('存在缺少 ID 或 opcode 的积木记录。');
            return;
        }
        if (!block.id || block.id.length > 256 || !block.opcode || block.opcode.length > 256) {
            errors.push('积木 ID 或 opcode 为空或超出长度限制。');
            return;
        }
        if (blockById[block.id]) {
            errors.push('积木 ID 重复：' + block.id);
            return;
        }
        if (block.comment !== null && block.comment !== undefined &&
            (typeof block.comment !== 'string' || !block.comment)) {
            errors.push('积木“' + block.id + '”的注释 ID 无效。');
        }
        if (typeof block.topLevel !== 'boolean') {
            errors.push('积木“' + block.id + '”缺少有效的顶层标记。');
        } else if (block.topLevel &&
            (!Number.isFinite(block.x) || !Number.isFinite(block.y))) {
            errors.push('顶层积木“' + block.id + '”的位置无效。');
        }
        if (typeof block.shadow !== 'boolean') {
            errors.push('积木“' + block.id + '”缺少有效的阴影标记。');
        }
        if (block.parent !== null && block.parent !== undefined &&
            (typeof block.parent !== 'string' || !block.parent)) {
            errors.push('积木“' + block.id + '”的父级引用无效。');
        }
        if (block.next !== null && block.next !== undefined &&
            (typeof block.next !== 'string' || !block.next)) {
            errors.push('积木“' + block.id + '”的后续引用无效。');
        }
        if (!block.fields || typeof block.fields !== 'object' || Array.isArray(block.fields)) {
            errors.push('积木“' + block.id + '”的字段结构无效。');
        } else {
            Object.keys(block.fields).forEach(fieldName => {
                const field = block.fields[fieldName];
                if (!field || typeof field !== 'object' || Array.isArray(field) ||
                    !Object.prototype.hasOwnProperty.call(field, 'value')) {
                    errors.push('积木“' + block.id + '”的字段“' + fieldName + '”结构无效。');
                }
            });
        }
        blockById[block.id] = block;
    });

    document.rootIds.forEach(id => {
        if (typeof id !== 'string' || !id) {
            errors.push('顶层积木 ID 无效。');
        } else if (!blockById[id]) {
            errors.push('顶层积木不存在：' + id);
        }
    });

    const missingById = Object.create(null);
    document.blocks.forEach(block => {
        if (!block || !block.opcode) return;
        const opcode = block.opcode;
        const extensionId = isCoreOpcode(opcode) ? null :
            getExtensionIdForOpcode(opcode, loadedExtensions, document.extensionURLs, builtinIds);
        const loadedExtension = extensionId ? loadedById[extensionId] : null;
        if (extensionId && !loadedExtension) {
            // Never trust stale Blockly definitions as proof that an extension is loaded.
            const url = document.extensionURLs[extensionId] || null;
            const builtin = isBuiltinExtension(vm, extensionId);
            if (!missingById[extensionId]) {
                missingById[extensionId] = {id: extensionId, url, builtin};
                missingExtensions.push(missingById[extensionId]);
            }
        } else {
            let known = Boolean(ScratchBlocks.Blocks &&
                Object.prototype.hasOwnProperty.call(ScratchBlocks.Blocks, opcode));
            if (!known && loadedExtension) {
                known = loadedExtension.blocks.some(info =>
                    info.opcode === opcode || (extensionId + '_' + info.opcode) === opcode
                );
            }
            if (!known) {
                errors.push(extensionId ?
                    '扩展“' + extensionId + '”已加载，但缺少积木定义：' + opcode :
                    '当前环境没有积木定义：' + opcode);
            }
        }

        const externalURL = extensionId && document.extensionURLs[extensionId];
        if (externalURL && !/^https?:\/\//i.test(externalURL)) {
            errors.push(
                '扩展“' + extensionId + '”使用本地或不受支持的来源地址，不能通过积木文本加载。'
            );
        }
    });

    const referencedIds = new Set();
    document.blocks.forEach(block => {
        if (!block) return;
        if (block.next) referencedIds.add(block.next);
        Object.keys(block.inputs || {}).forEach(inputName => {
            getInputReferences(block.inputs[inputName]).forEach(id => referencedIds.add(id));
        });
        if (block.parent) referencedIds.add(block.parent);
    });
    referencedIds.forEach(id => {
        if (!blockById[id]) errors.push('积木引用了不存在的积木 ID：' + id);
    });

    const rootSet = new Set(document.rootIds);
    if (rootSet.size !== document.rootIds.length) {
        errors.push('顶层积木栈 ID 重复。');
    }
    document.rootIds.forEach(id => {
        const root = blockById[id];
        if (!root) return;
        if (root.topLevel !== true) errors.push('顶层积木标记不正确：' + id);
        if (root.parent) errors.push('顶层积木不应包含父级引用：' + id);
    });

    const connectedRoots = Object.keys(blockById).filter(id => blockById[id].topLevel === true);
    connectedRoots.forEach(id => {
        if (!rootSet.has(id)) errors.push('遗漏了一个顶层积木栈：' + id);
    });

    const parentReferences = Object.create(null);
    const childEdges = Object.create(null);
    const registerChild = (parentId, childId, connectionName) => {
        if (!childId) return;
        childEdges[parentId] = childEdges[parentId] || [];
        childEdges[parentId].push(childId);
        parentReferences[childId] = parentReferences[childId] || [];
        parentReferences[childId].push({parentId, connectionName});
    };
    document.blocks.forEach(block => {
        if (!block || !block.id) return;
        if (!block.inputs || typeof block.inputs !== 'object' || Array.isArray(block.inputs)) {
            errors.push('积木“' + block.id + '”的输入结构无效。');
            return;
        }
        Object.keys(block.inputs).forEach(inputName => {
            const descriptor = block.inputs[inputName];
            if (!descriptor || typeof descriptor !== 'object' || Array.isArray(descriptor)) {
                errors.push('积木“' + block.id + '”的输入“' + inputName + '”结构无效。');
                return;
            }
            // VM input records are keyed by input name and do not contain
            // Blockly's UI-only input name/type metadata. Validate the actual
            // serialized connection references below instead.
            if (descriptor.block !== null && descriptor.block !== undefined &&
                (typeof descriptor.block !== 'string' || !descriptor.block)) {
                errors.push('积木“' + block.id + '”的输入“' + inputName + '”引用无效。');
            }
            if (descriptor.shadow !== null && descriptor.shadow !== undefined &&
                (typeof descriptor.shadow !== 'string' || !descriptor.shadow)) {
                errors.push('积木“' + block.id + '”的阴影输入“' + inputName + '”引用无效。');
            }
            if (typeof descriptor.block === 'string') {
                registerChild(block.id, descriptor.block, 'input:' + inputName);
            }
            if (typeof descriptor.shadow === 'string' && descriptor.shadow !== descriptor.block) {
                registerChild(block.id, descriptor.shadow, 'shadow:' + inputName);
            }
        });
        if (block.next) {
            if (typeof block.next !== 'string') {
                errors.push('积木“' + block.id + '”的后续积木引用无效。');
            } else {
                registerChild(block.id, block.next, 'next');
            }
        }
    });

    Object.keys(blockById).forEach(id => {
        const block = blockById[id];
        const references = parentReferences[id] || [];
        if (block.topLevel === true) {
            if (references.length) errors.push('顶层积木被其他积木引用：' + id);
        } else {
            if (!block.parent) errors.push('非顶层积木缺少父级引用：' + id);
            if (!references.some(reference => reference.parentId === block.parent)) {
                errors.push('积木“' + id + '”的父级与实际连接不一致。');
            }
        }
        const parents = new Set(references.map(reference => reference.parentId));
        if (parents.size > 1) errors.push('积木“' + id + '”被多个父级重复引用。');
        if (references.length > 1) errors.push('积木“' + id + '”被多个连接重复引用。');
    });

    const visitState = Object.create(null);
    const visited = new Set();
    document.rootIds.forEach(rootId => {
        const traversal = [{id: rootId, exiting: false}];
        while (traversal.length) {
            const current = traversal.pop();
            const id = current.id;
            if (!blockById[id]) continue;
            if (current.exiting) {
                visitState[id] = 2;
                visited.add(id);
                continue;
            }
            if (visitState[id] === 1) {
                errors.push('积木连接中存在循环引用：' + id);
                continue;
            }
            if (visitState[id] === 2) continue;
            visitState[id] = 1;
            traversal.push({id, exiting: true});
            const children = childEdges[id] || [];
            for (let index = children.length - 1; index >= 0; index--) {
                traversal.push({id: children[index], exiting: false});
            }
        }
    });
    if (visited.size !== Object.keys(blockById).length) {
        errors.push('存在无法从顶层积木栈到达的孤立积木。');
    }

    const allowedVariableTypes = new Set(['', 'list', 'broadcast_msg']);
    const validatedVariableIds = new Set();
    document.variables.forEach((variable, index) => {
        if (!variable || typeof variable.id !== 'string' || !variable.id ||
            typeof variable.name !== 'string' || !variable.name) {
            errors.push('第 ' + (index + 1) + ' 个变量定义缺少有效的 ID 或名称。');
            return;
        }
        if (validatedVariableIds.has(variable.id)) {
            errors.push('变量 ID 重复：' + variable.id);
        }
        validatedVariableIds.add(variable.id);
        if (!allowedVariableTypes.has(variable.type)) {
            errors.push('变量“' + variable.name + '”的类型无效。');
        }
        if (variable.scope !== 'global' && variable.scope !== 'local') {
            errors.push('变量“' + variable.name + '”的作用域无效。');
        }
        if (variable.isCloud !== undefined && typeof variable.isCloud !== 'boolean') {
            errors.push('变量“' + variable.name + '”的云变量标记无效。');
        }
        if (variable.name.length > 256 || variable.id.length > 256) {
            errors.push('变量名称或 ID 超出允许长度。');
        }
    });
    const commentById = Object.create(null);
    const commentedBlockIds = new Set();
    document.comments.forEach(comment => {
        if (!comment || typeof comment.id !== 'string' || !comment.id ||
            typeof comment.blockId !== 'string' || !comment.blockId ||
            typeof comment.text !== 'string') {
            errors.push('存在格式无效的积木注释。');
            return;
        }
        if (commentById[comment.id]) {
            errors.push('积木注释 ID 重复：' + comment.id);
            return;
        }
        if (!blockById[comment.blockId]) {
            errors.push('积木注释引用了不存在的积木：' + comment.blockId);
        } else if (blockById[comment.blockId].comment !== comment.id) {
            errors.push('积木注释“' + comment.id + '”与积木的注释引用不一致。');
        }
        if (commentedBlockIds.has(comment.blockId)) {
            errors.push('同一个积木不能附带多个注释：' + comment.blockId);
        }
        commentedBlockIds.add(comment.blockId);
        if (comment.text.length > 8000) errors.push('积木注释超过 8000 个字符。');
        if (![comment.x, comment.y, comment.width, comment.height].every(Number.isFinite) ||
            comment.width <= 0 || comment.height <= 0) {
            errors.push('积木注释“' + comment.id + '”的位置或尺寸无效。');
        }
        commentById[comment.id] = comment;
    });
    Object.keys(blockById).forEach(id => {
        const commentId = blockById[id].comment;
        if (commentId && !commentById[commentId]) {
            errors.push('积木“' + id + '”引用了不存在的注释。');
        }
    });

    const knownVariables = new Set(document.variables.map(variable => variable && variable.id).filter(Boolean));
    const existingVariableIds = new Set();
    const editingTarget = vm.editingTarget;
    const stageTarget = vm.runtime.getTargetForStage();
    [stageTarget, editingTarget].forEach(target => {
        if (!target) return;
        Object.keys(target.variables || {}).forEach(id => existingVariableIds.add(id));
    });
    document.blocks.forEach(block => {
        Object.keys(block.fields || {}).forEach(fieldName => {
            const field = block.fields[fieldName];
            if (field && field.id &&
                (field.variableType || ['VARIABLE', 'LIST', 'BROADCAST_OPTION'].indexOf(field.name) !== -1) &&
                !knownVariables.has(field.id) && !existingVariableIds.has(field.id)) {
                errors.push('变量定义缺失：' + (field.value || field.id));
            }
        });
    });

    if (missingExtensions.length) {
        missingExtensions.forEach(extension => {
            const sourceInfo = extension.url ? '，来源：' + extension.url :
                (extension.builtin ? '，这是内置/Scratch 自动扩展' : '，文本中没有提供扩展 URL');
            errors.push('缺少扩展“' + extension.id + '”' + sourceInfo + '。请手动添加扩展后重新检查。');
        });
    }

    const hasUnsupportedExtensionSource = Object.keys(document.extensionURLs).some(id =>
        !/^https?:\/\//i.test(document.extensionURLs[id])
    );
    if (hasUnsupportedExtensionSource) {
        errors.push('文本包含本地代码或非 HTTP(S) 扩展来源，出于安全原因禁止导入。');
    }

    return {
        ok: errors.length === 0,
        errors,
        missingExtensions,
        stackCount: rootSet.size,
        blockCount: document.blocks.length,
        document
    };
};

const makeUniqueVariableName = (target, name, type) => {
    const used = Object.keys(target.variables || {}).map(id => target.variables[id])
        .filter(variable => variable.type === type)
        .map(variable => variable.name);
    if (used.indexOf(name) === -1) return name;
    let index = 2;
    while (used.indexOf(name + ' (' + index + ')') !== -1) index++;
    return name + ' (' + index + ')';
};

const generateUid = ScratchBlocks => {
    if (ScratchBlocks.utils && typeof ScratchBlocks.utils.genUid === 'function') {
        return ScratchBlocks.utils.genUid();
    }
    return 'twtext_' + Math.random().toString(36).slice(2, 12);
};

const prepareBlocksAndVariables = (document, target, vm, ScratchBlocks) => {
    const blocks = clone(document.blocks);
    const stage = vm.runtime.getTargetForStage();
    const idMap = Object.create(null);
    const warnings = [];
    const createdVariables = [];
    const usedVariableIds = new Set();
    vm.runtime.targets.forEach(runtimeTarget => {
        Object.keys(runtimeTarget.variables || {}).forEach(id => usedVariableIds.add(id));
    });
    const makeAvailableVariableId = () => {
        let id = generateUid(ScratchBlocks);
        while (usedVariableIds.has(id)) id = generateUid(ScratchBlocks);
        usedVariableIds.add(id);
        return id;
    };

    document.variables.forEach(variable => {
        if (!variable || !variable.id || !variable.name) return;
        let destination = variable.scope === 'global' ? stage : target;
        if (destination.isStage) destination = stage;

        const sameId = destination.variables && destination.variables[variable.id];
        if (sameId && sameId.name === variable.name && sameId.type === variable.type) {
            idMap[variable.id] = sameId.id;
            return;
        }

        const existing = Object.keys(destination.variables || {}).map(id => destination.variables[id])
            .find(item => item.name === variable.name && item.type === variable.type);
        if (existing) {
            idMap[variable.id] = existing.id;
            return;
        }

        const idExistsAnywhere = usedVariableIds.has(variable.id);
        const unsafeId = ['__proto__', 'constructor', 'prototype'].indexOf(variable.id) !== -1;
        const id = sameId || idExistsAnywhere || unsafeId ?
            makeAvailableVariableId() : variable.id;
        usedVariableIds.add(id);
        const name = makeUniqueVariableName(destination, variable.name, variable.type);
        destination.createVariable(id, name, variable.type, false);
        if (destination.variables[id]) {
            destination.variables[id].value = clone(variable.value);
            createdVariables.push(id);
        }
        idMap[variable.id] = id;
        if (variable.isCloud) warnings.push('云变量“' + variable.name + '”将作为普通变量导入。');
    });

    blocks.forEach(block => {
        Object.keys(block.fields || {}).forEach(fieldName => {
            const field = block.fields[fieldName];
            if (field && field.id && idMap[field.id]) {
                field.id = idMap[field.id];
                const stageVariable = stage.variables && stage.variables[field.id];
                const localVariable = target.variables && target.variables[field.id];
                const variable = localVariable || stageVariable;
                if (variable) field.value = variable.name;
            }
        });
    });

    return {blocks, warnings, createdVariables};
};

const remapImportedIds = (blocks, comments, target, ScratchBlocks, offset) => {
    const usedBlockIds = new Set(Object.keys(target.blocks._blocks || {}));
    const usedCommentIds = new Set(Object.keys(target.comments || {}));
    const blockIdMap = Object.create(null);
    const commentIdMap = Object.create(null);
    const createId = used => {
        let id = generateUid(ScratchBlocks);
        while (used.has(id)) id = generateUid(ScratchBlocks);
        used.add(id);
        return id;
    };

    blocks.forEach(block => {
        blockIdMap[block.id] = createId(usedBlockIds);
    });
    comments.forEach(comment => {
        commentIdMap[comment.id] = createId(usedCommentIds);
    });

    blocks.forEach(block => {
        const oldId = block.id;
        block.id = blockIdMap[oldId];
        if (block.parent) block.parent = blockIdMap[block.parent];
        if (block.next) block.next = blockIdMap[block.next];
        Object.keys(block.inputs || {}).forEach(inputName => {
            const input = block.inputs[inputName];
            if (typeof input.block === 'string') input.block = blockIdMap[input.block];
            if (typeof input.shadow === 'string') input.shadow = blockIdMap[input.shadow];
        });
        if (block.comment) block.comment = commentIdMap[block.comment];
        if (block.topLevel && offset) {
            block.x = (Number(block.x) || 0) + offset;
            block.y = (Number(block.y) || 0) + offset;
        }
    });

    const remappedComments = comments.map(comment => ({
        id: commentIdMap[comment.id],
        blockId: blockIdMap[comment.blockId],
        text: comment.text,
        x: comment.x + offset,
        y: comment.y + offset,
        width: comment.width,
        height: comment.height,
        minimized: comment.minimized
    }));
    return {blocks, comments: remappedComments, blockIdMap};
};

const createSpriteForImport = async (vm, sourceTarget) => {
    if (!sourceTarget || !sourceTarget.id) throw new Error('无法确定要导入到哪个角色。');
    const existingIds = new Set(vm.runtime.targets.map(target => target.id));
    const sprite = JSON.parse(vm.toJSON(sourceTarget.id));
    sprite.isStage = false;
    const baseName = '积木文本';
    const names = vm.runtime.targets.filter(target => target.isSprite()).map(target => target.getName());
    let name = baseName;
    let suffix = 2;
    while (names.indexOf(name) !== -1) {
        name = baseName + ' (' + suffix + ')';
        suffix++;
    }
    sprite.name = name;
    sprite.blocks = {};
    sprite.variables = {};
    sprite.lists = {};
    sprite.broadcasts = {};
    sprite.comments = {};
    delete sprite.extensionURLs;

    await vm.addSprite(sprite);
    const created = vm.runtime.targets.find(target =>
        !existingIds.has(target.id) && target.isSprite()
    );
    if (!created) throw new Error('角色创建完成，但无法找到新角色。');
    return created;
};

const importBlockText = async (source, mode, ScratchBlocks, vm, workspace) => {
    const validation = await validateBlockText(source, ScratchBlocks, vm);
    if (!validation.ok) throw new Error(validation.errors.join('\n'));
    if (mode !== 'current' && mode !== 'new') throw new Error('未知的导入目标。');
    if (mode === 'current' && validation.stackCount > 1) {
        throw new Error('文本包含多个顶层积木栈，只能导入到新角色。');
    }

    const document = validation.document;
    const sourceTarget = vm.editingTarget;
    if (mode === 'new') {
        const definedVariableIds = new Set(document.variables.map(variable => variable.id));
        const stageVariables = vm.runtime.getTargetForStage().variables || {};
        document.blocks.forEach(block => {
            Object.keys(block.fields || {}).forEach(fieldName => {
                const field = block.fields[fieldName];
                const isVariable = field && field.id &&
                    (field.variableType ||
                        ['VARIABLE', 'LIST', 'BROADCAST_OPTION'].indexOf(field.name) !== -1);
                if (isVariable && !definedVariableIds.has(field.id) && !stageVariables[field.id]) {
                    throw new Error('无法导入到新角色：缺少局部变量定义“' + (field.value || field.id) + '”。');
                }
            });
        });
    }
    let target = null;
    let createdSprite = false;
    try {
        if (mode === 'new') {
            target = await createSpriteForImport(vm, sourceTarget);
            createdSprite = true;
            vm.setEditingTarget(target.id);
        } else {
            target = vm.editingTarget;
        }

        const prepared = prepareBlocksAndVariables(document, target, vm, ScratchBlocks);
        const remapped = remapImportedIds(
            prepared.blocks,
            document.comments,
            target,
            ScratchBlocks,
            mode === 'current' ? 40 : 0
        );
        remapped.blocks.forEach(block => target.blocks.createBlock(block));
        target.blocks.updateTargetSpecificBlocks(target.isStage);
        remapped.comments.forEach(comment => {
            target.createComment(
                comment.id,
                comment.blockId,
                comment.text,
                comment.x,
                comment.y,
                comment.width,
                comment.height,
                comment.minimized
            );
        });
        const previousUndoStack = mode === 'current' && workspace &&
            Array.isArray(workspace.undoStack_) ? workspace.undoStack_.slice() : null;
        vm.refreshWorkspace();
        // Keep the current sprite's existing history; a new sprite starts with a clean history.
        if (previousUndoStack) {
            workspace.undoStack_ = previousUndoStack;
            if (Array.isArray(workspace.redoStack_)) workspace.redoStack_.length = 0;
        }
        const events = ScratchBlocks.Events;
        if (workspace && events && events.BlockCreate && events.fire && events.setGroup) {
            events.setGroup(true);
            try {
                prepared.createdVariables.forEach(variableId => {
                    const variable = workspace.getVariableById(variableId);
                    if (variable && events.VarCreate) events.fire(new events.VarCreate(variable));
                });
                document.rootIds.forEach(rootId => {
                    const importedRootId = remapped.blockIdMap[rootId];
                    const rootBlock = workspace.getBlockById(importedRootId);
                    if (rootBlock) events.fire(new events.BlockCreate(rootBlock));
                });
            } finally {
                events.setGroup(false);
            }
        }
        if (typeof vm.emitTargetsUpdate === 'function') vm.emitTargetsUpdate();
        return {
            targetName: target.getName(),
            warnings: prepared.warnings,
            stackCount: validation.stackCount,
            blockCount: validation.blockCount
        };
    } catch (error) {
        if (createdSprite && target && vm.runtime.getTargetById(target.id)) {
            try {
                vm.deleteSprite(target.id);
                if (sourceTarget && vm.runtime.getTargetById(sourceTarget.id)) {
                    vm.setEditingTarget(sourceTarget.id);
                }
            } catch (cleanupError) {
                // Preserve the original import error.
            }
        }
        throw error;
    }
};

const isEnabled = () => {
    try {
        return localStorage.getItem(BLOCK_TEXT_ENABLED_KEY) === 'true';
    } catch (error) {
        return false;
    }
};

const installBlockTextTools = (ScratchBlocks, workspace, vm, openModal) => {
    const showError = error => openModal('error', {message: error.message || String(error)});
    const exportRoots = async roots => {
        try {
            const text = await buildBlockText(roots, vm);
            openModal('export', {text});
        } catch (error) {
            showError(error);
        }
    };

    window.__wwhBlockTextTools = {
        import: () => openModal('import', {}),
        getLocale: () => vm.getLocale(),
        exportStack: roots => exportRoots(roots),
        exportAll: () => {
            const roots = workspace.getTopBlocks(true);
            if (!roots.length) {
                showError(new Error('当前角色没有可导出的积木。'));
                return;
            }
            exportRoots(roots);
        }
    };

    if (!ScratchBlocks.BlockSvg || !ScratchBlocks.BlockSvg.prototype) return;
    const prototype = ScratchBlocks.BlockSvg.prototype;
    if (prototype.__wwhBlockTextPatched) return;

    const original = prototype.showContextMenu_;
    prototype.showContextMenu_ = function (...args) {
        const block = this;
        const contextMenu = ScratchBlocks.ContextMenu;
        const originalShow = contextMenu.show;
        if (isEnabled()) {
            contextMenu.show = function (event, options, rtl) {
                options.push({
                    text: /^zh/i.test(window.__wwhBlockTextTools.getLocale()) ?
                        '导出积木为文本' : 'Export block as text',
                    enabled: true,
                    callback: () => {
                        const root = getRootBlock(block);
                        const currentTools = window.__wwhBlockTextTools;
                        if (root && currentTools && currentTools.exportStack) {
                            currentTools.exportStack([root]);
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
};

export {
    BLOCK_TEXT_ENABLED_KEY,
    buildBlockText,
    importBlockText,
    installBlockTextTools,
    parseBlockText,
    validateBlockText
};
