import PropTypes from 'prop-types';
import React from 'react';
import {injectIntl, intlShape} from 'react-intl';
import Box from '../box/box.jsx';
import Modal from '../../containers/modal.jsx';
import {
    importBlockText,
    validateBlockText
} from '../../lib/tw-block-text';
import styles from './block-text-modal.css';

class BlockTextModal extends React.PureComponent {
    constructor (props) {
        super(props);
        this.state = {
            text: props.payload && props.payload.text ? props.payload.text : '',
            checkedText: null,
            checking: false,
            importing: false,
            result: null,
            message: props.payload && props.payload.message ? props.payload.message : '',
            success: false
        };
        this.handleChange = this.handleChange.bind(this);
        this.handleCheck = this.handleCheck.bind(this);
        this.handleImport = this.handleImport.bind(this);
    }
    get isChinese () {
        return /^zh/i.test(this.props.intl.locale || '');
    }
    t (zh, en) {
        return this.isChinese ? zh : en;
    }
    handleChange (event) {
        this.setState({
            text: event.target.value,
            checkedText: null,
            result: null,
            success: false,
            message: ''
        });
    }
    async handleCheck () {
        const checkedText = this.state.text;
        this.setState({checking: true, result: null, checkedText: null, message: ''});
        try {
            const result = await validateBlockText(
                checkedText,
                this.props.ScratchBlocks,
                this.props.vm
            );
            this.setState(state => ({
                result: state.text === checkedText ? result : null,
                checkedText: state.text === checkedText ? checkedText : null,
                checking: false
            }));
        } catch (error) {
            this.setState(state => ({
                checking: false,
                checkedText: null,
                message: state.text === checkedText ? (error.message || String(error)) : ''
            }));
        }
    }
    async handleImport (mode) {
        if (this.state.checkedText !== this.state.text || !this.state.result || !this.state.result.ok) return;
        const sourceText = this.state.text;
        this.setState({importing: true, message: '', success: false});
        try {
            const result = await importBlockText(
                sourceText,
                mode,
                this.props.ScratchBlocks,
                this.props.vm,
                this.props.workspace
            );
            const summary = this.t(
                '已导入到“' + result.targetName + '”，共 ' + result.stackCount +
                    ' 组积木、' + result.blockCount + ' 个积木。',
                'Imported into "' + result.targetName + '": ' + result.stackCount +
                    ' stack(s), ' + result.blockCount + ' block(s).'
            );
            const warnings = result.warnings.length ? '\n' + result.warnings.join('\n') : '';
            this.setState({
                importing: false,
                success: true,
                message: summary + warnings
            });
        } catch (error) {
            const message = error.message || String(error);
            this.setState({importing: false, message});
            try {
                const result = await validateBlockText(
                    sourceText,
                    this.props.ScratchBlocks,
                    this.props.vm
                );
                this.setState(state => state.text === sourceText ?
                    {result, checkedText: sourceText} : {result: null, checkedText: null});
            } catch (validationError) {
                this.setState({result: null, checkedText: null});
            }
        }
    }
    render () {
        const {mode, payload, onClose} = this.props;
        const {text, checking, importing, result, message, success} = this.state;
        const isExport = mode === 'export';
        const isError = mode === 'error';
        const checked = this.state.checkedText === text && result && result.ok;
        const currentImportDisabled = !checked || result.stackCount !== 1 || importing || success;
        const newImportDisabled = !checked || importing || success;

        return (
            <Modal
                className={styles.modalContent}
                contentLabel={this.t('积木文本互转', 'Block text import and export')}
                onRequestClose={onClose}
                id="wwhBlockTextModal"
            >
                <Box className={styles.body}>
                    <header className={styles.header}>
                        <div>
                            <strong>
                                {isExport ? this.t('导出积木文本', 'Export block text') :
                                    isError ? this.t('无法导出', 'Export unavailable') :
                                        this.t('导入积木文本', 'Import block text')}
                            </strong>
                            <p>
                                {isExport ?
                                    this.t(
                                        '复制下方可编辑的 TWScript 中文脚本。缩进用 4 个空格，多个独立脚本用 @新栈 分隔；扩展通过 import、def 和 命名空间.别名(...) 声明。',
                                        'Copy the editable TWScript source. Use 4 spaces for indentation and @新栈 to separate scripts; extensions use import, def, and namespace.alias(...).'
                                    ) :
                                    isError ?
                                        this.t('本次操作未能完成。', 'The operation could not be completed.') :
                                        this.t(
                                            '先检查文本和扩展环境，通过后才能导入。',
                                            'Check the text and extension environment before importing.'
                                        )}
                            </p>
                        </div>
                        <button className={styles.closeButton} onClick={onClose}>
                            {this.t('关闭', 'Close')}
                        </button>
                    </header>

                    {isError ? (
                        <div className={styles.error}>{payload && payload.message}</div>
                    ) : (
                        <textarea
                            className={styles.textarea}
                            value={text}
                            readOnly={isExport}
                            disabled={checking || importing}
                            spellCheck={false}
                            placeholder={this.t(
                                '在此粘贴 TWScript/3 中文脚本或旧版文本…',
                                'Paste TWScript/3 source or legacy text here…'
                            )}
                            onChange={this.handleChange}
                            onFocus={event => {
                                if (isExport) event.target.select();
                            }}
                        />
                    )}

                    {!isExport && !isError && result && (
                        <section className={result.ok ? styles.result : styles.error}>
                            <strong>
                                {result.ok ?
                                    this.t('检查通过', 'Check passed') :
                                    this.t('检查未通过', 'Check failed')}
                            </strong>
                            {result.ok ? (
                                <p>
                                    {this.t(
                                        result.stackCount + ' 组顶层积木栈，' + result.blockCount + ' 个积木。',
                                        result.stackCount + ' top-level stack(s), ' + result.blockCount + ' block(s).'
                                    )}
                                </p>
                            ) : (
                                <ul>
                                    {result.errors.map((error, index) => (
                                        <li key={index}>{error}</li>
                                    ))}
                                </ul>
                            )}
                            {result.missingExtensions && result.missingExtensions.length > 0 && (
                                <div className={styles.extensionList}>
                                    {result.missingExtensions.map(extension => (
                                        <div key={extension.id}>
                                            <strong>{extension.id}</strong>
                                            {extension.url ? (
                                                <div className={styles.url}>{extension.url}</div>
                                            ) : (
                                                <div>
                                                    {extension.builtin ?
                                                        this.t(
                                                            '这是内置/Scratch 自动扩展，请在添加扩展菜单中手动添加。',
                                                            'This is a built-in/Scratch extension. ' +
                                                            'Add it manually from the extensions menu.'
                                                        ) :
                                                        this.t('文本未提供扩展 URL，请自行查找并手动添加。',
                                                            'No extension URL was included. Find and add it manually.')}
                                                </div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </section>
                    )}

                    {message && !isError && (
                        <div className={success ? styles.result : styles.error}>{message}</div>
                    )}

                    <footer className={styles.actions}>
                        {!isExport && !isError && (
                            <button
                                className={styles.secondaryButton}
                                disabled={checking || importing || !text.trim()}
                                onClick={this.handleCheck}
                            >
                                {checking ? this.t('正在检查…', 'Checking…') : this.t('检查', 'Check')}
                            </button>
                        )}
                        {!isExport && !isError && (
                            <button
                                className={styles.primaryButton}
                                disabled={currentImportDisabled}
                                onClick={() => this.handleImport('current')}
                                title={result && result.stackCount > 1 ?
                                    this.t(
                                        '多个顶层积木栈只能导入到新角色。',
                                        'Multiple top-level stacks can only be imported into a new sprite.'
                                    ) : ''}
                            >
                                {this.t('导入当前角色', 'Import into current sprite')}
                            </button>
                        )}
                        {!isExport && !isError && (
                            <button
                                className={styles.primaryButton}
                                disabled={newImportDisabled}
                                onClick={() => this.handleImport('new')}
                            >
                                {this.t('导入到新角色', 'Import into new sprite')}
                            </button>
                        )}
                        {(isExport || isError || success) && (
                            <button className={styles.primaryButton} onClick={onClose}>
                                {this.t('完成', 'Done')}
                            </button>
                        )}
                    </footer>
                </Box>
            </Modal>
        );
    }
}

BlockTextModal.propTypes = {
    intl: intlShape.isRequired,
    mode: PropTypes.string.isRequired,
    payload: PropTypes.object,
    ScratchBlocks: PropTypes.object.isRequired,
    vm: PropTypes.object.isRequired,
    workspace: PropTypes.object,
    onClose: PropTypes.func.isRequired
};

export default injectIntl(BlockTextModal);
