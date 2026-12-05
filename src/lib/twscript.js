const HEADER = 'TWScript/3';

const hasOnlyKeys = (record, allowed) => Object.keys(record || {})
    .every(name => allowed.indexOf(name) !== -1);

const hasFields = (block, names) => names.every(name =>
    Object.prototype.hasOwnProperty.call(block.fields || {}, name)
);

const getField = (block, name) => {
    const field = block && block.fields && block.fields[name];
    return field && field.value !== undefined ? String(field.value) : '';
};

const getInputIds = (block, name) => {
    const input = block && block.inputs && block.inputs[name];
    if (!input) return {block: null, shadow: null};
    if (typeof input === 'string') return {block: input, shadow: null};
    if (Array.isArray(input)) return {block: input[1] || null, shadow: input[2] || null};
    return {
        block: typeof input.block === 'string' ? input.block : null,
        shadow: typeof input.shadow === 'string' ? input.shadow : null
    };
};

const hasShadowFallback = block => Object.keys(block.inputs || {}).some(name => {
    const ids = getInputIds(block, name);
    return Boolean(ids.block && ids.shadow && ids.block !== ids.shadow);
});

const getInputChild = (block, name, byId) => {
    const ids = getInputIds(block, name);
    return (ids.block && byId[ids.block]) || (ids.shadow && byId[ids.shadow]) || null;
};

const extensionBlockInfo = (vm, opcode) => {
    const categories = vm && vm.runtime && vm.runtime._blockInfo || [];
    for (const category of categories) {
        for (const block of category.blocks || []) {
            if (block && block.info && block.json && block.json.type === opcode) {
                return {category, info: block.info, json: block.json};
            }
        }
    }
    return null;
};

const argumentNames = text => {
    const source = Array.isArray(text) ? text.join(' ') : String(text || '');
    const names = [];
    const pattern = /\[([^\]]+)\]/g;
    let match;
    while ((match = pattern.exec(source))) {
        if (names.indexOf(match[1]) === -1) names.push(match[1]);
    }
    return names;
};

const extensionArgumentNames = metadata => {
    const info = metadata.info || {};
    const names = [];
    const argumentMap = info.arguments || {};
    const argumentKeys = Object.keys(metadata.json || {})
        .filter(key => /^args[0-9]+$/.test(key))
        .sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)));
    argumentKeys.forEach(key => {
        (metadata.json[key] || []).forEach(argument => {
            if (argument && argument.name &&
                Object.prototype.hasOwnProperty.call(argumentMap, argument.name) &&
                names.indexOf(argument.name) === -1) {
                names.push(argument.name);
            }
        });
    });
    return names.length ? names : argumentNames(info.text);
};

const localizedExtensionBlockText = (metadata, fallback) => {
    if (metadata && metadata.json) {
        const messageKeys = Object.keys(metadata.json)
            .filter(key => /^message[0-9]+$/.test(key))
            .sort((a, b) => Number(a.slice(7)) - Number(b.slice(7)));
        const text = messageKeys.map(key => String(metadata.json[key]).replace(/%[0-9]+/g, ' ')).join(' ');
        if (text.trim()) return text;
    }
    return fallback;
};

const scriptIdentifier = (value, fallback) => {
    const identifier = String(value || '')
        .replace(/\[[^\]]+\]/g, '')
        .replace(/[^A-Za-z0-9_\u3400-\u9fff]/g, '');
    return identifier || String(fallback || 'extension').replace(/[^A-Za-z0-9_]/g, '') || 'extension';
};

const CORE_BLOCK_PREFIXES = [
    'argument', 'colour', 'control', 'data', 'event', 'looks',
    'math', 'motion', 'operator', 'procedures', 'sensing', 'sound'
];

const isCoreOpcode = opcode => CORE_BLOCK_PREFIXES.some(prefix =>
    opcode.indexOf(prefix + '_') === 0
);

const getExtensionForOpcode = (opcode, extensions) => isCoreOpcode(opcode) ? null : extensions
    .filter(extension => opcode.indexOf(extension.id + '_') === 0)
    .sort((a, b) => b.id.length - a.id.length)[0] || null;

const getFullExtensionOpcode = (extension, block) => {
    const opcode = block && block.opcode;
    if (typeof opcode !== 'string' || !opcode) return null;
    return opcode.indexOf(extension.id + '_') === 0 ? opcode : extension.id + '_' + opcode;
};

const assertUniqueExtensionOpcodes = (usedBlocks, loadedExtensions) => {
    usedBlocks.forEach(block => {
        if (!block || typeof block.opcode !== 'string') return;
        const owners = loadedExtensions.filter(extension =>
            (extension.blocks || []).some(extensionBlock =>
                getFullExtensionOpcode(extension, extensionBlock) === block.opcode
            )
        );
        const ownerIds = owners.map(extension => extension.id);
        if (ownerIds.length > 1) {
            throw new Error(
                '真实 opcode“' + block.opcode + '”同时被多个扩展声明：' +
                ownerIds.join('、') +
                '。请调整其中一个扩展的 opcode 后再导出，避免导入时无法确定积木来源。'
            );
        }
    });
};

const makeExtensionContext = (usedBlocks, loadedExtensions, vm) => {
    const usedExtensions = loadedExtensions.filter(extension =>
        usedBlocks.some(block => {
            const owner = getExtensionForOpcode(block.opcode || '', loadedExtensions);
            return owner && owner.id === extension.id;
        })
    );
    const namespaces = Object.create(null);
    const aliases = Object.create(null);
    const imports = [];
    usedExtensions.forEach(extension => {
        const id = extension.id;
        const extensionCategory = (vm.runtime._blockInfo || []).find(category => category.id === id);
        if (!extensionCategory || typeof extensionCategory.name !== 'string' || !extensionCategory.name.trim()) {
            throw new Error('无法读取扩展“' + id + '”当前语言的名称，请重新加载扩展后再导出。');
        }
        const namespaceBase = scriptIdentifier(extensionCategory.name, id);
        let namespace = namespaceBase;
        let suffix = 2;
        while (Object.prototype.hasOwnProperty.call(namespaces, namespace)) {
            namespace = namespaceBase + '_' + suffix++;
        }
        namespaces[namespace] = id;
        const source = extension.builtin || !extension.url ? 'builtin://' + id : extension.url;
        imports.push('import ' + id + ' (as ' + namespace + ') from ' + JSON.stringify(source));
        const usedOpcodes = usedBlocks.filter(block => {
            const owner = getExtensionForOpcode(block.opcode || '', loadedExtensions);
            return owner && owner.id === id;
        }).map(block => block.opcode)
            .filter((opcode, index, all) => all.indexOf(opcode) === index);
        const aliasUsed = Object.create(null);
        usedOpcodes.forEach(opcode => {
            const localOpcode = opcode.slice(id.length + 1);
            const blockInfo = extension.blocks.find(block =>
                block.opcode === localOpcode || block.opcode === opcode
            );
            if (!blockInfo) {
                throw new Error('扩展“' + id + '”没有积木定义“' + opcode + '”，无法导出。');
            }
            const runtimeInfo = extensionBlockInfo(vm, opcode);
            if (!runtimeInfo || !runtimeInfo.json) {
                throw new Error('无法读取扩展积木“' + opcode + '”当前语言的 i18n 文案，请重新加载扩展后再导出。');
            }
            const localizedText = localizedExtensionBlockText(runtimeInfo, '');
            if (!localizedText || !localizedText.trim()) {
                throw new Error('扩展积木“' + opcode + '”没有可用的当前语言名称，无法生成别名。');
            }
            const aliasBase = scriptIdentifier(localizedText, localOpcode);
            let alias = aliasBase;
            let index = 2;
            while (aliasUsed[alias]) alias = aliasBase + '_' + index++;
            aliasUsed[alias] = true;
            aliases[opcode] = {id, namespace, alias, text: blockInfo.text};
        });
    });
    const definitions = Object.keys(aliases).sort().map(opcode =>
        'def ' + opcode + ':' + aliases[opcode].alias
    );
    return {namespaces, aliases, imports, definitions};
};

const formatLiteral = value => {
    if (value === true) return '真';
    if (value === false) return '假';
    if (value === null || value === undefined) return '""';
    const text = String(value);
    if (text.trim() !== '' && Number.isFinite(Number(text))) return text;
    return JSON.stringify(text);
};

const isHatBlock = (block, vm) => {
    if (!block) return false;
    if (block.opcode === 'procedures_definition' || block.opcode.indexOf('event_when') === 0) return true;
    const hats = vm && vm.runtime && vm.runtime._hats;
    return Boolean(hats && hats[block.opcode]);
};

const formatExpression = (block, byId, depth) => {
    if (!block || depth > 40 || hasShadowFallback(block)) return null;
    const opcode = block.opcode;
    const field = name => getField(block, name);
    if (['math_number', 'math_angle', 'math_positive_number', 'math_whole_number'].indexOf(opcode) !== -1) {
        if (!hasOnlyKeys(block.inputs, []) || !hasOnlyKeys(block.fields, ['NUM']) ||
            !hasFields(block, ['NUM'])) return null;
        return field('NUM') || '0';
    }
    if (opcode === 'text') {
        if (!hasOnlyKeys(block.inputs, []) || !hasOnlyKeys(block.fields, ['TEXT']) ||
            !hasFields(block, ['TEXT'])) return null;
        return JSON.stringify(field('TEXT'));
    }
    if (opcode === 'colour_picker') {
        if (!hasOnlyKeys(block.inputs, []) || !hasOnlyKeys(block.fields, ['COLOUR']) ||
            !hasFields(block, ['COLOUR'])) return null;
        return JSON.stringify(field('COLOUR'));
    }
    if (opcode === 'data_variable') {
        if (!hasOnlyKeys(block.inputs, []) || !hasOnlyKeys(block.fields, ['VARIABLE']) ||
            !hasFields(block, ['VARIABLE'])) return null;
        return '[' + field('VARIABLE') + ']';
    }
    if (/^[a-zA-Z0-9_-]+_menu_[a-zA-Z0-9_]+$/.test(opcode)) {
        const fields = Object.keys(block.fields || {});
        if (!hasOnlyKeys(block.inputs, []) || fields.length !== 1) return null;
        return JSON.stringify(field(fields[0]));
    }
    const binary = {
        operator_add: '+',
        operator_subtract: '-',
        operator_multiply: '*',
        operator_divide: '/',
        operator_mod: '%',
        operator_lt: '<',
        operator_gt: '>',
        operator_equals: '==',
        operator_and: '且',
        operator_or: '或'
    };
    if (binary[opcode]) {
        const numericOperator = ['operator_add', 'operator_subtract', 'operator_multiply',
            'operator_divide', 'operator_mod'].indexOf(opcode) !== -1;
        const inputNames = numericOperator ? ['NUM1', 'NUM2'] : ['OPERAND1', 'OPERAND2'];
        if (!hasOnlyKeys(block.inputs, inputNames) || !hasOnlyKeys(block.fields, [])) return null;
        const left = formatExpression(getInputChild(block, inputNames[0], byId), byId, depth + 1);
        const right = formatExpression(getInputChild(block, inputNames[1], byId), byId, depth + 1);
        if (left === null || right === null) return null;
        return '(' + left + ' ' + binary[opcode] + ' ' + right + ')';
    }
    if (opcode === 'operator_not') {
        if (!hasOnlyKeys(block.inputs, ['OPERAND']) || !hasOnlyKeys(block.fields, [])) return null;
        const value = formatExpression(getInputChild(block, 'OPERAND', byId), byId, depth + 1);
        return value === null ? null : '非 ' + value;
    }
    if (opcode === 'operator_random') {
        if (!hasOnlyKeys(block.inputs, ['FROM', 'TO']) || !hasOnlyKeys(block.fields, [])) return null;
        const from = formatExpression(getInputChild(block, 'FROM', byId), byId, depth + 1);
        const to = formatExpression(getInputChild(block, 'TO', byId), byId, depth + 1);
        return from === null || to === null ? null : '随机(' + from + ', ' + to + ')';
    }
    if (opcode === 'operator_join') {
        if (!hasOnlyKeys(block.inputs, ['STRING1', 'STRING2']) || !hasOnlyKeys(block.fields, [])) return null;
        const first = formatExpression(getInputChild(block, 'STRING1', byId), byId, depth + 1);
        const second = formatExpression(getInputChild(block, 'STRING2', byId), byId, depth + 1);
        return first === null || second === null ? null : '连接(' + first + ', ' + second + ')';
    }
    return null;
};

const formatCoreBlock = (block, byId) => {
    if (hasShadowFallback(block)) return null;
    const value = name => formatExpression(getInputChild(block, name, byId), byId, 0);
    const field = name => getField(block, name);
    const templates = {
        event_whenflagclicked: () => '当绿旗被点击',
        event_whenkeypressed: () => '当按下 ' + field('KEY_OPTION') + ' 键',
        event_whenthisspriteclicked: () => '当角色被点击',
        event_whenstageclicked: () => '当舞台被点击',
        motion_movesteps: () => value('STEPS') === null ? null : '移动 ' + value('STEPS') + ' 步',
        motion_turnright: () => value('DEGREES') === null ? null : '右转 ' + value('DEGREES') + ' 度',
        motion_turnleft: () => value('DEGREES') === null ? null : '左转 ' + value('DEGREES') + ' 度',
        motion_gotoxy: () => value('X') === null || value('Y') === null ? null :
            '移动到 x: ' + value('X') + ' y: ' + value('Y'),
        looks_say: () => value('MESSAGE') === null ? null : '说 ' + value('MESSAGE'),
        looks_think: () => value('MESSAGE') === null ? null : '思考 ' + value('MESSAGE'),
        control_repeat: () => value('TIMES') === null ? null : '重复执行 ' + value('TIMES') + ' 次',
        control_forever: () => '一直重复',
        control_if: () => value('CONDITION') === null ? null : '如果 ' + value('CONDITION') + ' 那么',
        control_if_else: () => value('CONDITION') === null ? null : '如果 ' + value('CONDITION') + ' 那么，否则',
        control_wait: () => value('DURATION') === null ? null : '等待 ' + value('DURATION') + ' 秒',
        data_setvariableto: () => value('VALUE') === null ? null :
            '将变量 [' + field('VARIABLE') + '] 设为 ' + value('VALUE'),
        data_changevariableby: () => value('VALUE') === null ? null :
            '将变量 [' + field('VARIABLE') + '] 增加 ' + value('VALUE')
    };
    const result = templates[block.opcode] ? templates[block.opcode]() : null;
    if (result === null) return null;
    const allowedInputs = {
        event_whenflagclicked: [],
        event_whenkeypressed: [],
        event_whenthisspriteclicked: [],
        event_whenstageclicked: [],
        motion_movesteps: ['STEPS'],
        motion_turnright: ['DEGREES'],
        motion_turnleft: ['DEGREES'],
        motion_gotoxy: ['X', 'Y'],
        looks_say: ['MESSAGE'],
        looks_think: ['MESSAGE'],
        control_repeat: ['TIMES', 'SUBSTACK'],
        control_forever: ['SUBSTACK'],
        control_if: ['CONDITION', 'SUBSTACK'],
        control_if_else: ['CONDITION', 'SUBSTACK', 'SUBSTACK2'],
        control_wait: ['DURATION'],
        data_setvariableto: ['VALUE'],
        data_changevariableby: ['VALUE']
    };
    const allowedFields = {
        event_whenflagclicked: [],
        event_whenkeypressed: ['KEY_OPTION'],
        event_whenthisspriteclicked: [],
        event_whenstageclicked: [],
        motion_movesteps: [],
        motion_turnright: [],
        motion_turnleft: [],
        motion_gotoxy: [],
        looks_say: [],
        looks_think: [],
        control_repeat: [],
        control_forever: [],
        control_if: [],
        control_if_else: [],
        control_wait: [],
        data_setvariableto: ['VARIABLE'],
        data_changevariableby: ['VARIABLE']
    };
    const expectedInputs = allowedInputs[block.opcode] || [];
    const expectedFields = allowedFields[block.opcode] || [];
    if (!hasOnlyKeys(block.inputs, expectedInputs) ||
        !hasOnlyKeys(block.fields, expectedFields) ||
        !hasFields(block, expectedFields)) return null;
    return result;
};

const formatExtensionBlock = (block, byId, context, vm) => {
    if (hasShadowFallback(block)) return null;
    const alias = context.aliases[block.opcode];
    if (!alias) return null;
    const metadata = extensionBlockInfo(vm, block.opcode);
    if (!metadata) return null;
    const info = metadata.info;
    if (info.isDynamic || block.mutation) return null;
    const names = extensionArgumentNames(metadata);
    const argumentTypes = info.arguments || {};
    const expectedInputs = [];
    const expectedFields = [];
    names.forEach(name => {
        const argInfo = argumentTypes[name] || {};
        if (String(argInfo.type || '').toLowerCase() === 'image') return;
        const menu = argInfo.menu && metadata.category.menuInfo &&
            metadata.category.menuInfo[argInfo.menu];
        if (argInfo.menu && menu && !menu.acceptReporters) expectedFields.push(name);
        else expectedInputs.push(name);
    });
    getSubstackInputs(block).forEach(name => expectedInputs.push(name));
    if (!hasOnlyKeys(block.inputs, expectedInputs) ||
        !hasOnlyKeys(block.fields, expectedFields)) return null;
    const args = [];
    names.forEach(name => {
        const argInfo = info.arguments && info.arguments[name] || {};
        if (String(argInfo.type || '').toLowerCase() === 'image') return;
        const menu = argInfo.menu && metadata.category.menuInfo &&
            metadata.category.menuInfo[argInfo.menu];
        if (argInfo.menu && menu && !menu.acceptReporters) {
            const field = block.fields && block.fields[name];
            if (!field && argInfo.defaultValue === undefined) {
                args.push(null);
                return;
            }
            args.push(formatLiteral(field && field.value !== undefined ? field.value : argInfo.defaultValue));
            return;
        }
        const child = getInputChild(block, name, byId);
        const type = String(argInfo.type || '').toLowerCase();
        if (!child && type === 'boolean' && argInfo.defaultValue === undefined) {
            args.push('无');
            return;
        }
        const expression = child ? formatExpression(child, byId, 0) :
            (argInfo.defaultValue !== undefined ? formatLiteral(argInfo.defaultValue) : null);
        args.push(expression);
    });
    if (args.some(value => value === null)) return null;
    return alias.namespace + '.' + alias.alias + (args.length ? '(' + args.join(', ') + ')' : '');
};

const getSubstackInputs = block => Object.keys(block.inputs || {})
    .filter(name => /^SUBSTACK(?:[2-9][0-9]*)?$/.test(name));

const modelMeta = block => {
    const excluded = new Set([
        'id', 'opcode', 'next', 'parent', 'inputs', 'fields',
        'topLevel', 'x', 'y'
    ]);
    const meta = {};
    Object.keys(block).forEach(key => {
        if (!excluded.has(key)) meta[key] = block[key];
    });
    return meta;
};

const renderGenericStack = (id, depth, byId, lines, visited, includeNext) => {
    while (id && byId[id] && !visited.has(id)) {
        const block = byId[id];
        visited.add(id);
        lines.push('    '.repeat(depth) + '积木 ' + JSON.stringify(block.opcode));
        const meta = modelMeta(block);
        if (Object.keys(meta).length) {
            lines.push('    '.repeat(depth + 1) + '@元数据 ' + JSON.stringify(meta));
        }
        if (block.topLevel) {
            lines.push('    '.repeat(depth + 1) + '@位置 ' +
                (Number(block.x) || 0) + ' ' + (Number(block.y) || 0));
        }
        Object.keys(block.fields || {}).forEach(name => {
            lines.push('    '.repeat(depth + 1) + '@字段 ' + JSON.stringify(name) +
                ' = ' + JSON.stringify(block.fields[name]));
        });
        Object.keys(block.inputs || {}).forEach(name => {
            const ids = getInputIds(block, name);
            lines.push('    '.repeat(depth + 1) + '@输入 ' + JSON.stringify(name));
            if (ids.shadow && byId[ids.shadow]) {
                lines.push('    '.repeat(depth + 2) + '@影子');
                renderGenericStack(ids.shadow, depth + 3, byId, lines, visited, true);
            }
            if (ids.block && byId[ids.block] && ids.block !== ids.shadow) {
                lines.push('    '.repeat(depth + 2) + '@内容');
                renderGenericStack(ids.block, depth + 3, byId, lines, visited, true);
            }
        });
        id = includeNext ? block.next : null;
    }
};

const renderScriptStack = (id, depth, byId, lines, visited, context, vm) => {
    while (id && byId[id] && !visited.has(id)) {
        const block = byId[id];
        visited.add(id);
        const extension = formatExtensionBlock(block, byId, context, vm);
        const natural = extension || formatCoreBlock(block, byId);
        if (natural === null) {
            renderGenericStack(id, depth, byId, lines, visited, false);
            if (isHatBlock(block, vm) && block.next) {
                renderScriptStack(block.next, depth + 1, byId, lines, visited, context, vm);
                return;
            }
            id = block.next;
            continue;
        }
        lines.push('    '.repeat(depth) + natural);
        if (block.topLevel) {
            lines.push('    '.repeat(depth + 1) + '@位置 ' +
                (Number(block.x) || 0) + ' ' + (Number(block.y) || 0));
        }
        const meta = modelMeta(block);
        if (Object.keys(meta).some(key => key !== 'shadow')) {
            lines.push('    '.repeat(depth + 1) + '@元数据 ' + JSON.stringify(meta));
        }
        const branches = getSubstackInputs(block);
        if (extension) {
            branches.forEach(name => {
                const child = getInputIds(block, name).block;
                if (!child || !byId[child]) return;
                lines.push('    '.repeat(depth + 1) + '@分支 ' + JSON.stringify(name));
                renderScriptStack(child, depth + 2, byId, lines, visited, context, vm);
            });
        } else if (branches.length) {
            const first = getInputIds(block, 'SUBSTACK').block;
            if (first && byId[first]) renderScriptStack(first, depth + 1, byId, lines, visited, context, vm);
            if (block.opcode === 'control_if_else' && block.inputs.SUBSTACK2) {
                const second = getInputIds(block, 'SUBSTACK2').block;
                if (second && byId[second]) {
                    lines.push('    '.repeat(depth + 1) + '否则');
                    renderScriptStack(second, depth + 1, byId, lines, visited, context, vm);
                }
            }
        }
        if (isHatBlock(block, vm) && block.next) {
            renderScriptStack(block.next, depth + 1, byId, lines, visited, context, vm);
            return;
        }
        id = block.next;
    }
};

const renderTWScript = async (document, vm) => {
    const loadedExtensions = (await vm.getLoadedExtensions()).map(extension =>
        Object.assign({}, extension, {blocks: extension.blocks || []})
    );
    assertUniqueExtensionOpcodes(document.blocks, loadedExtensions);
    const context = makeExtensionContext(document.blocks, loadedExtensions, vm);
    const missingExtensionBlocks = document.blocks.filter(block =>
        !isCoreOpcode(block.opcode) && !context.aliases[block.opcode]
    );
    if (missingExtensionBlocks.length) {
        throw new Error('以下扩展积木没有已加载的扩展或当前语言定义，请先手动加载扩展后再导出：' +
            missingExtensionBlocks.map(block => block.opcode).join('、'));
    }
    const byId = Object.create(null);
    document.blocks.forEach(block => { byId[block.id] = block; });
    const lines = [HEADER];
    context.imports.forEach(line => lines.push(line));
    context.definitions.forEach(line => lines.push(line));
    (document.variables || []).forEach(variable => lines.push('@变量 ' + JSON.stringify(variable)));
    (document.comments || []).forEach(comment => lines.push('@注释 ' + JSON.stringify(comment)));
    if (context.imports.length || context.definitions.length ||
        (document.variables || []).length || (document.comments || []).length) lines.push('');
    const visited = new Set();
    document.rootIds.forEach((id, index) => {
        if (index) lines.push('@新栈');
        renderScriptStack(id, 0, byId, lines, visited, context, vm);
    });
    const missing = document.blocks.filter(block => !visited.has(block.id));
    if (missing.length) {
        throw new Error('存在无法安全导出的孤立积木：' +
            missing.map(block => block.opcode).join('、'));
    }
    return lines.join('\n');
};

const makeParser = (vm, definitions, variables) => {
    let nextId = 0;
    const blocks = [];
    const byId = Object.create(null);
    const variableByName = Object.create(null);
    variables.forEach(variable => { variableByName[variable.name] = variable; });
    const extensionAliases = Object.create(null);
    definitions.forEach(definition => {
        extensionAliases[definition.namespace + '.' + definition.alias] = definition;
    });
    const newId = () => 'twscript_' + (++nextId);
    const makeBlock = (opcode, parent, topLevel) => {
        const block = {
            id: newId(),
            opcode,
            next: null,
            parent: parent || null,
            inputs: {},
            fields: {},
            shadow: false,
            topLevel: Boolean(topLevel)
        };
        const coreBranches = {
            control_repeat: ['SUBSTACK'],
            control_forever: ['SUBSTACK'],
            control_if: ['SUBSTACK'],
            control_if_else: ['SUBSTACK', 'SUBSTACK2']
        }[opcode] || [];
        coreBranches.forEach(name => {
            block.inputs[name] = {block: null, shadow: null};
        });
        if (topLevel) {
            block.x = 40;
            block.y = 40;
        }
        blocks.push(block);
        byId[block.id] = block;
        return block;
    };
    const setField = (block, name, value, id, variableType) => {
        const field = {name, value: String(value)};
        if (id) field.id = id;
        if (variableType !== undefined) field.variableType = variableType;
        block.fields[name] = field;
    };
    const getVariable = name => {
        if (!variableByName[name]) {
            const variable = {
                id: 'twscript_var_' + (Object.keys(variableByName).length + 1),
                name,
                type: '',
                value: 0,
                isCloud: false,
                scope: 'local'
            };
            variableByName[name] = variable;
            variables.push(variable);
        }
        return variableByName[name];
    };
    const connectInput = (parent, name, child, kind) => {
        const descriptor = parent.inputs[name] || {block: null, shadow: null};
        if (kind === 'shadow') descriptor.shadow = child.id;
        else descriptor.block = child.id;
        parent.inputs[name] = descriptor;
        child.parent = parent.id;
        child.topLevel = false;
        delete child.x;
        delete child.y;
    };
    const attachLiteral = (parent, inputName, value, type) => {
        let opcode = 'text';
        let fieldName = 'TEXT';
        if (type === 'number' || type === 'angle') {
            opcode = type === 'angle' ? 'math_angle' : 'math_number';
            fieldName = 'NUM';
        } else if (type === 'color') {
            opcode = 'colour_picker';
            fieldName = 'COLOUR';
        }
        const child = makeBlock(opcode, parent.id, false);
        child.shadow = true;
        setField(child, fieldName, value);
        connectInput(parent, inputName, child, 'shadow');
        return child;
    };
    const splitArguments = source => {
        const result = [];
        let start = 0;
        let depth = 0;
        let quote = '';
        let escaped = false;
        for (let index = 0; index < source.length; index++) {
            const char = source[index];
            if (quote) {
                if (escaped) escaped = false;
                else if (char === '\\') escaped = true;
                else if (char === quote) quote = '';
            } else if (char === '"' || char === "'") quote = char;
            else if (char === '(' || char === '[') depth++;
            else if (char === ')' || char === ']') depth--;
            else if (char === ',' && depth === 0) {
                result.push(source.slice(start, index).trim());
                start = index + 1;
            }
        }
        if (source.slice(start).trim()) result.push(source.slice(start).trim());
        return result;
    };
    const splitBinaryExpression = source => {
        const operators = [
            [' 且 ', 'operator_and'],
            [' 或 ', 'operator_or'],
            [' == ', 'operator_equals'],
            [' = ', 'operator_equals'],
            [' < ', 'operator_lt'],
            [' > ', 'operator_gt'],
            [' + ', 'operator_add'],
            [' - ', 'operator_subtract'],
            [' * ', 'operator_multiply'],
            [' / ', 'operator_divide'],
            [' % ', 'operator_mod']
        ];
        let depth = 0;
        let quote = '';
        let escaped = false;
        for (let index = 0; index < source.length; index++) {
            const character = source[index];
            if (quote) {
                if (escaped) escaped = false;
                else if (character === '\\') escaped = true;
                else if (character === quote) quote = '';
                continue;
            }
            if (character === '"' || character === "'") {
                quote = character;
                continue;
            }
            if (character === '(' || character === '[') {
                depth++;
                continue;
            }
            if (character === ')' || character === ']') {
                depth--;
                continue;
            }
            if (depth !== 0) continue;
            const match = operators.find(([operator]) =>
                source.slice(index, index + operator.length) === operator
            );
            if (match) {
                return {
                    left: source.slice(0, index).trim(),
                    right: source.slice(index + match[0].length).trim(),
                    opcode: match[1]
                };
            }
        }
        return null;
    };

    const parseExpression = (source, parent, inputName, preferredType) => {
        const text = source.trim();
        if (!text) return attachLiteral(parent, inputName, '', preferredType || 'string');
        if (text === '真' || text === '假') {
            const child = makeBlock('operator_equals', parent.id, false);
            attachLiteral(child, 'OPERAND1', 1, 'number');
            attachLiteral(child, 'OPERAND2', text === '真' ? 1 : 0, 'number');
            connectInput(parent, inputName, child, 'block');
            return child;
        }
        if (/^\[[^\]]+\]$/.test(text)) {
            const variable = getVariable(text.slice(1, -1));
            const child = makeBlock('data_variable', parent.id, false);
            setField(child, 'VARIABLE', variable.name, variable.id, variable.type);
            connectInput(parent, inputName, child, 'block');
            return child;
        }
        if (/^-?(?:\d+\.?\d*|\.\d+)$/.test(text)) {
            return attachLiteral(parent, inputName, text, preferredType || 'number');
        }
        if (/^"(?:[^"\\]|\\.)*"$/.test(text)) {
            let value;
            try { value = JSON.parse(text); } catch (error) {
                throw new Error('字符串格式错误：' + text);
            }
            return attachLiteral(parent, inputName, value, preferredType || 'string');
        }
        const call = text.match(/^(随机|连接)\((.*)\)$/);
        if (call) {
            const args = splitArguments(call[2]);
            const opcode = call[1] === '随机' ? 'operator_random' : 'operator_join';
            const child = makeBlock(opcode, parent.id, false);
            const inputNames = call[1] === '随机' ? ['FROM', 'TO'] : ['STRING1', 'STRING2'];
            args.forEach((arg, index) => {
                if (inputNames[index]) parseExpression(arg, child, inputNames[index]);
            });
            connectInput(parent, inputName, child, 'block');
            return child;
        }
        if (text[0] === '(' && text[text.length - 1] === ')') {
            const inner = text.slice(1, -1).trim();
            const binary = splitBinaryExpression(inner);
            if (binary) {
                const child = makeBlock(binary.opcode, parent.id, false);
                const numericOperators = [
                    'operator_add', 'operator_subtract', 'operator_multiply',
                    'operator_divide', 'operator_mod'
                ];
                const names = numericOperators.indexOf(binary.opcode) !== -1 ?
                    ['NUM1', 'NUM2'] : ['OPERAND1', 'OPERAND2'];
                parseExpression(binary.left, child, names[0]);
                parseExpression(binary.right, child, names[1]);
                connectInput(parent, inputName, child, 'block');
                return child;
            }
        }
        if (text.indexOf('非 ') === 0) {
            const child = makeBlock('operator_not', parent.id, false);
            parseExpression(text.slice(2), child, 'OPERAND');
            connectInput(parent, inputName, child, 'block');
            return child;
        }
        throw new Error('无法解析表达式：' + text);
    };
    const createExtensionBlock = (opcode, args, parent, topLevel) => {
        const block = makeBlock(opcode, parent, topLevel);
        const metadata = extensionBlockInfo(vm, opcode);
        if (!metadata) return block;
        const info = metadata.info;
        const names = extensionArgumentNames(metadata);
        const argumentTypes = info.arguments || {};
        for (let branchIndex = 0; branchIndex < (Number(info.branchCount) || 0); branchIndex++) {
            const branchName = 'SUBSTACK' + (branchIndex > 0 ? branchIndex + 1 : '');
            block.inputs[branchName] = {block: null, shadow: null};
        }
        const valueArgs = names.filter(name =>
            String(argumentTypes[name] && argumentTypes[name].type || '').toLowerCase() !== 'image'
        );
        if (args.length > valueArgs.length) {
            throw new Error('扩展积木“' + opcode + '”收到过多参数。');
        }
        valueArgs.forEach((name, index) => {
            const argInfo = argumentTypes[name] || {};
            const type = String(argInfo.type || '').toLowerCase();
            const rawValue = args[index] !== undefined ? args[index] :
                (argInfo.defaultValue !== undefined ? formatLiteral(argInfo.defaultValue) :
                    (type === 'boolean' ? '无' : (type === 'number' || type === 'angle' ? '0' : '""')));
            if (type === 'boolean' && rawValue === '无') return;
            const menuInfo = argInfo.menu && metadata.category.menuInfo &&
                metadata.category.menuInfo[argInfo.menu];
            if (argInfo.menu && menuInfo && !menuInfo.acceptReporters) {
                let value = rawValue;
                if (value[0] === '"') {
                    try { value = JSON.parse(value); } catch (error) { /* keep source value */ }
                }
                setField(block, name, value);
                return;
            }
            if (argInfo.menu && menuInfo && menuInfo.acceptReporters) {
                const child = makeBlock(metadata.category.id + '_menu_' + argInfo.menu, block.id, false);
                let value = rawValue;
                if (value[0] === '"') {
                    try { value = JSON.parse(value); } catch (error) { /* keep source value */ }
                }
                setField(child, argInfo.menu, value);
                child.shadow = true;
                connectInput(block, name, child, 'shadow');
                return;
            }
            const typeMap = {number: 'number', angle: 'angle', string: 'string', color: 'color'};
            if (typeMap[type]) {
                let value = rawValue;
                if (value[0] === '"') {
                    try { value = JSON.parse(value); } catch (error) { /* keep source value */ }
                }
                attachLiteral(block, name, value, typeMap[type]);
                return;
            }
            if (type === 'boolean') {
                parseExpression(rawValue, block, name);
                return;
            }
            const customField = metadata.category.customFieldTypes &&
                metadata.category.customFieldTypes[argInfo.type];
            if (customField && customField.argumentTypeInfo && customField.argumentTypeInfo.shadow) {
                const shadowInfo = customField.argumentTypeInfo.shadow;
                const child = makeBlock(shadowInfo.type, block.id, false);
                let value = rawValue;
                if (value[0] === '"') {
                    try { value = JSON.parse(value); } catch (error) { /* keep source value */ }
                }
                setField(child, shadowInfo.fieldName, value);
                child.shadow = true;
                connectInput(block, name, child, 'shadow');
                return;
            }
            if (type === 'note' || type === 'matrix' || type === 'costume' || type === 'sound') {
                const customTypes = {
                    note: ['note', 'NOTE'],
                    matrix: ['matrix', 'MATRIX'],
                    costume: ['looks_costume', 'COSTUME'],
                    sound: ['sound_sounds_menu', 'SOUND_MENU']
                };
                const shadowInfo = customTypes[type];
                const child = makeBlock(shadowInfo[0], block.id, false);
                let value = rawValue;
                if (value[0] === '"') {
                    try { value = JSON.parse(value); } catch (error) { /* keep source value */ }
                }
                setField(child, shadowInfo[1], value);
                child.shadow = true;
                connectInput(block, name, child, 'shadow');
                return;
            }
            parseExpression(rawValue, block, name);
        });
        return block;
    };

    const parseNatural = (text, parent, topLevel) => {
        let match;
        let block;
        if (text === '当绿旗被点击') return makeBlock('event_whenflagclicked', parent, topLevel);
        if (text === '当角色被点击') return makeBlock('event_whenthisspriteclicked', parent, topLevel);
        if (text === '当舞台被点击') return makeBlock('event_whenstageclicked', parent, topLevel);
        if ((match = text.match(/^当按下 (.+) 键$/))) {
            block = makeBlock('event_whenkeypressed', parent, topLevel);
            setField(block, 'KEY_OPTION', match[1]);
            return block;
        }
        if ((match = text.match(/^移动 (.+) 步$/))) {
            block = makeBlock('motion_movesteps', parent, topLevel);
            parseExpression(match[1], block, 'STEPS', 'number');
            return block;
        }
        if ((match = text.match(/^右转 (.+) 度$/))) {
            block = makeBlock('motion_turnright', parent, topLevel);
            parseExpression(match[1], block, 'DEGREES', 'number');
            return block;
        }
        if ((match = text.match(/^左转 (.+) 度$/))) {
            block = makeBlock('motion_turnleft', parent, topLevel);
            parseExpression(match[1], block, 'DEGREES', 'number');
            return block;
        }
        if ((match = text.match(/^移动到 x: (.+) y: (.+)$/))) {
            block = makeBlock('motion_gotoxy', parent, topLevel);
            parseExpression(match[1], block, 'X', 'number');
            parseExpression(match[2], block, 'Y', 'number');
            return block;
        }
        if ((match = text.match(/^说 (.+)$/))) {
            block = makeBlock('looks_say', parent, topLevel);
            parseExpression(match[1], block, 'MESSAGE', 'string');
            return block;
        }
        if ((match = text.match(/^思考 (.+)$/))) {
            block = makeBlock('looks_think', parent, topLevel);
            parseExpression(match[1], block, 'MESSAGE', 'string');
            return block;
        }
        if ((match = text.match(/^重复执行 (.+) 次$/))) {
            block = makeBlock('control_repeat', parent, topLevel);
            parseExpression(match[1], block, 'TIMES', 'number');
            return block;
        }
        if (text === '一直重复') return makeBlock('control_forever', parent, topLevel);
        if ((match = text.match(/^如果 (.+) 那么，否则$/))) {
            block = makeBlock('control_if_else', parent, topLevel);
            parseExpression(match[1], block, 'CONDITION');
            return block;
        }
        if ((match = text.match(/^如果 (.+) 那么$/))) {
            block = makeBlock('control_if', parent, topLevel);
            parseExpression(match[1], block, 'CONDITION');
            return block;
        }
        if ((match = text.match(/^等待 (.+) 秒$/))) {
            block = makeBlock('control_wait', parent, topLevel);
            parseExpression(match[1], block, 'DURATION', 'number');
            return block;
        }
        if ((match = text.match(/^将变量 \[(.+)\] 设为 (.+)$/))) {
            block = makeBlock('data_setvariableto', parent, topLevel);
            const variable = getVariable(match[1]);
            setField(block, 'VARIABLE', variable.name, variable.id, variable.type);
            parseExpression(match[2], block, 'VALUE');
            return block;
        }
        if ((match = text.match(/^将变量 \[(.+)\] 增加 (.+)$/))) {
            block = makeBlock('data_changevariableby', parent, topLevel);
            const variable = getVariable(match[1]);
            setField(block, 'VARIABLE', variable.name, variable.id, variable.type);
            parseExpression(match[2], block, 'VALUE');
            return block;
        }
        return null;
    };

    return {
        blocks, byId, variables, extensionAliases, makeBlock, setField, connectInput,
        parseExpression, createExtensionBlock, parseNatural
    };
};

const parseTWScript = (source, ScratchBlocks, vm) => {
    if (!vm || !ScratchBlocks) throw new Error('解析 TWScript/3 需要当前积木环境。');
    const rawLines = source.replace(/^\uFEFF/, '').split(/\r?\n/);
    if (!rawLines.length || rawLines[0].trim() !== HEADER) throw new Error('TWScript/3 文件头无效。');
    const imports = [];
    const definitions = [];
    const variables = [];
    const comments = [];
    let firstCodeLine = 1;
    const importPattern = /^import ([A-Za-z0-9_-]+) \(as ([A-Za-z0-9_\u3400-\u9fff]+)\) from ("(?:[^"\\]|\\.)*")$/;
    const definitionPattern = /^def ([A-Za-z0-9_-]+):([A-Za-z0-9_\u3400-\u9fff]+)$/;
    while (firstCodeLine < rawLines.length) {
        const text = rawLines[firstCodeLine].trim();
        if (!text) {
            firstCodeLine++;
            continue;
        }
        let match;
        if ((match = text.match(importPattern))) {
            let url;
            try { url = JSON.parse(match[3]); } catch (error) {
                throw new Error('扩展导入地址格式错误。');
            }
            if (imports.some(item => item.id === match[1] || item.namespace === match[2])) {
                throw new Error('扩展导入声明重复：' + match[1]);
            }
            if (url !== 'builtin://' + match[1] && !/^https?:\/\//i.test(url)) {
                throw new Error('扩展“' + match[1] + '”的来源地址不安全。只允许内置扩展或 HTTP(S) 地址。');
            }
            imports.push({id: match[1], namespace: match[2], url});
            firstCodeLine++;
            continue;
        }
        if ((match = text.match(definitionPattern))) {
            definitions.push({opcode: match[1], alias: match[2]});
            firstCodeLine++;
            continue;
        }
        if (text.indexOf('@变量 ') === 0) {
            try { variables.push(JSON.parse(text.slice(4))); } catch (error) {
                throw new Error('变量声明格式错误。');
            }
            firstCodeLine++;
            continue;
        }
        if (text.indexOf('@注释 ') === 0) {
            try { comments.push(JSON.parse(text.slice(4))); } catch (error) {
                throw new Error('注释声明格式错误。');
            }
            firstCodeLine++;
            continue;
        }
        break;
    }
    definitions.forEach(definition => {
        const imported = imports.slice().sort((a, b) => b.id.length - a.id.length)
            .find(item => definition.opcode.indexOf(item.id + '_') === 0);
        if (!imported) throw new Error('积木定义“' + definition.opcode + '”没有对应的 import 声明。');
        definition.namespace = imported.namespace;
    });
    const parser = makeParser(vm, definitions, variables);
    const sourceLines = rawLines.slice(firstCodeLine).map((line, index) => {
        if (line.indexOf('\t') !== -1) throw new Error('第 ' + (firstCodeLine + index + 1) + ' 行不能使用制表符缩进。');
        const spaces = (line.match(/^ */) || [''])[0].length;
        if (spaces % 4 !== 0) throw new Error('第 ' + (firstCodeLine + index + 1) + ' 行的缩进必须是 4 个空格的倍数。');
        return {indent: spaces, text: line.trim(), number: firstCodeLine + index + 1};
    }).filter(line => line.text);

    const connectStack = (index, indent, parent, connection, shadow) => {
        const roots = [];
        let cursor = index;
        let previous = null;
        while (cursor < sourceLines.length) {
            const line = sourceLines[cursor];
            if (line.indent !== indent || line.text.indexOf('@') === 0 || line.text === '否则') break;
            const parsed = parseNode(cursor, indent, parent, roots.length === 0);
            const block = parsed.block;
            if (previous) {
                previous.next = block.id;
                block.parent = previous.id;
                block.topLevel = false;
                delete block.x;
                delete block.y;
            } else if (parent) {
                parser.connectInput(parent, connection, block, shadow ? 'shadow' : 'block');
            } else {
                block.topLevel = true;
                block.parent = null;
                if (block.x === undefined) block.x = 40 + roots.length * 40;
                if (block.y === undefined) block.y = 40;
            }
            roots.push(block.id);
            previous = block;
            cursor = parsed.next;
        }
        return {roots, next: cursor};
    };

    const parseNode = (index, indent, parent, topLevel) => {
        const line = sourceLines[index];
        const text = line.text;
        let block;
        let cursor = index + 1;
        let generic = false;
        const genericMatch = text.match(/^积木 ("(?:[^"\\]|\\.)*")$/);
        if (genericMatch) {
            let opcode;
            try { opcode = JSON.parse(genericMatch[1]); } catch (error) {
                throw new Error('第 ' + line.number + ' 行的 opcode 格式无效。');
            }
            block = parser.makeBlock(opcode, parent && parent.id, topLevel);
            generic = true;
        } else {
            block = parser.parseNatural(text, parent && parent.id, topLevel);
            if (!block) {
                const extensionMatch = text.match(/^([^\s.]+)\.([^\s(.]+)(?:\((.*)\))?$/);
                if (!extensionMatch) throw new Error('第 ' + line.number + ' 行无法识别：' + text);
                const definition = parser.extensionAliases[extensionMatch[1] + '.' + extensionMatch[2]];
                if (!definition) throw new Error('没有定义扩展积木别名：' + extensionMatch[1] + '.' + extensionMatch[2]);
                const args = [];
                const input = extensionMatch[3] || '';
                let start = 0;
                let depth = 0;
                let quote = '';
                let escaped = false;
                for (let i = 0; i < input.length; i++) {
                    const ch = input[i];
                    if (quote) {
                        if (escaped) escaped = false;
                        else if (ch === '\\') escaped = true;
                        else if (ch === quote) quote = '';
                    } else if (ch === '"' || ch === "'") quote = ch;
                    else if (ch === '(' || ch === '[') depth++;
                    else if (ch === ')' || ch === ']') depth--;
                    else if (ch === ',' && depth === 0) {
                        args.push(input.slice(start, i).trim());
                        start = i + 1;
                    }
                }
                if (input.slice(start).trim()) args.push(input.slice(start).trim());
                block = parser.createExtensionBlock(definition.opcode, args, parent && parent.id, topLevel);
            }
        }
        while (cursor < sourceLines.length && sourceLines[cursor].indent > indent) {
            const childLine = sourceLines[cursor];
            if (childLine.indent !== indent + 4) {
                throw new Error('第 ' + childLine.number + ' 行缩进层级不正确。');
            }
            if (childLine.text.indexOf('@元数据 ') === 0) {
                let meta;
                try { meta = JSON.parse(childLine.text.slice(5)); } catch (error) {
                    throw new Error('积木元数据格式错误。');
                }
                Object.keys(meta).forEach(key => {
                    if (['id', 'opcode', 'parent', 'next', 'inputs', 'fields', 'topLevel'].indexOf(key) === -1) {
                        block[key] = meta[key];
                    }
                });
                cursor++;
                continue;
            }
            if (childLine.text.indexOf('@位置 ') === 0) {
                const position = childLine.text.slice(4).split(/\s+/).map(Number);
                if (position.length !== 2 || !position.every(Number.isFinite)) throw new Error('积木位置格式错误。');
                block.x = position[0];
                block.y = position[1];
                cursor++;
                continue;
            }
            if (generic && childLine.text.indexOf('@字段 ') === 0) {
                const fieldMatch = childLine.text.match(/^@字段 ("(?:[^"\\]|\\.)*") = (.+)$/);
                if (!fieldMatch) throw new Error('积木字段格式错误。');
                let name;
                let field;
                try {
                    name = JSON.parse(fieldMatch[1]);
                    field = JSON.parse(fieldMatch[2]);
                } catch (error) { throw new Error('积木字段不是有效数据。'); }
                block.fields[name] = field;
                cursor++;
                continue;
            }
            if (generic && childLine.text.indexOf('@输入 ') === 0) {
                let name;
                try { name = JSON.parse(childLine.text.slice(4)); } catch (error) {
                    throw new Error('积木输入名称格式错误。');
                }
                if (!block.inputs[name]) block.inputs[name] = {block: null, shadow: null};
                cursor++;
                while (cursor < sourceLines.length && sourceLines[cursor].indent === indent + 8) {
                    const role = sourceLines[cursor].text;
                    if (role !== '@影子' && role !== '@内容') throw new Error('输入连接必须是 @影子 或 @内容。');
                    cursor++;
                    const childStack = connectStack(cursor, indent + 12, block, name, role === '@影子');
                    cursor = childStack.next;
                    if (!childStack.roots.length) throw new Error('输入连接缺少子积木。');
                }
                continue;
            }
            if (!generic && childLine.text.indexOf('@分支 ') === 0) {
                let name;
                try { name = JSON.parse(childLine.text.slice(4)); } catch (error) {
                    throw new Error('扩展分支名称格式错误。');
                }
                cursor++;
                const branch = connectStack(cursor, indent + 8, block, name, false);
                cursor = branch.next;
                if (!branch.roots.length) throw new Error('分支“' + name + '”缺少积木。');
                continue;
            }
            if (!generic && childLine.text === '否则' && block.opcode === 'control_if_else') {
                cursor++;
                const branch = connectStack(cursor, indent + 4, block, 'SUBSTACK2', false);
                cursor = branch.next;
                continue;
            }
            if (isHatBlock(block, vm)) {
                const body = connectStack(cursor, indent + 4, null, null, false);
                if (!body.roots.length) throw new Error('事件积木的内部脚本栈为空。');
                const firstBodyBlock = parser.byId[body.roots[0]];
                block.next = firstBodyBlock.id;
                firstBodyBlock.parent = block.id;
                firstBodyBlock.topLevel = false;
                delete firstBodyBlock.x;
                delete firstBodyBlock.y;
                cursor = body.next;
                continue;
            }
            const controlBlocks = [
                'control_repeat', 'control_forever', 'control_if', 'control_if_else'
            ];
            if (!generic && controlBlocks.indexOf(block.opcode) !== -1) {
                const firstBranch = block.inputs.SUBSTACK;
                const branchName = firstBranch && (firstBranch.block || firstBranch.shadow) ?
                    'SUBSTACK2' : 'SUBSTACK';
                const branch = connectStack(cursor, indent + 4, block, branchName, false);
                if (!branch.roots.length) throw new Error('控制积木的内部积木栈为空。');
                cursor = branch.next;
                continue;
            }
            throw new Error('无法识别积木属性：' + childLine.text);
        }
        return {block, next: cursor};
    };

    const rootIds = [];
    let rootCursor = 0;
    while (rootCursor < sourceLines.length) {
        const currentLine = sourceLines[rootCursor];
        if (currentLine.indent !== 0) {
            throw new Error('第 ' + currentLine.number + ' 行没有对应的上级积木。');
        }
        if (currentLine.text === '@新栈') {
            rootCursor++;
            if (rootCursor >= sourceLines.length) throw new Error('脚本末尾不能出现空的 @新栈。');
            continue;
        }
        const parsedStack = connectStack(rootCursor, 0, null, null, false);
        if (!parsedStack.roots.length || parsedStack.next === rootCursor) {
            throw new Error('第 ' + currentLine.number + ' 行无法形成顶层积木栈。');
        }
        rootIds.push(parsedStack.roots[0]);
        rootCursor = parsedStack.next;
    }
    if (!rootIds.length) throw new Error('脚本中没有顶层积木。');
    const extensionURLs = Object.create(null);
    imports.forEach(item => {
        if (item.url !== 'builtin://' + item.id) extensionURLs[item.id] = item.url;
    });
    return {
        format: 'wwh.twscript',
        version: 1,
        sourceTargetId: vm.editingTarget && vm.editingTarget.id,
        rootIds,
        blocks,
        extensionURLs,
        variables,
        comments
    };
};

export {HEADER, parseTWScript, renderTWScript};
