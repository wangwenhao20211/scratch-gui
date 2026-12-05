import PropTypes from 'prop-types';
import React from 'react';
import {FormattedMessage, injectIntl} from 'react-intl';
import {connect} from 'react-redux';

import LanguageMenu from './language-menu.jsx';
import MenuBarMenu from './menu-bar-menu.jsx';
import {MenuSection, MenuItem, Submenu} from '../menu/menu.jsx';
import MenuLabel from './tw-menu-label.jsx';
import TWAccentThemeMenu from './tw-theme-accent.jsx';
import TWGuiThemeMenu from './tw-theme-gui.jsx';
import TWBlocksThemeMenu from './tw-theme-blocks.jsx';
import TWDesktopSettings from './tw-desktop-settings.jsx';

import menuBarStyles from './menu-bar.css';
import styles from './settings-menu.css';

import dropdownCaret from './dropdown-caret.svg';
import settingsIcon from './icon--settings.svg';
import {BLOCK_CLEANUP_ENABLED_KEY} from '../../lib/tw-block-cleanup';
import {BLOCK_TEXT_ENABLED_KEY} from '../../lib/tw-block-text';

import {
    openWwhSecurityMenu,
    closeWwhSecurityMenu,
    wwhSecurityMenuOpen,
    openExperimentalMenu,
    closeExperimentalMenu,
    experimentalMenuOpen
} from '../../reducers/menus';

const WwhPanelsMenuComponent = ({
    isOpen,
    onOpen,
    onClose,
    onOpenSecurity,
    onOpenNetwork
}) => {
    const handleToggle = () => {
        if (isOpen) {
            onClose();
        } else {
            onOpen();
        }
    };
    return (
        <MenuItem expanded={isOpen}>
            <div
                className={styles.option}
                onClick={handleToggle}
            >
                <span className={styles.submenuLabel}>
                    <FormattedMessage
                        defaultMessage="安全见解"
                        description="Security panel submenu label"
                        id="wwh.menuBar.security"
                    />
                </span>
                <img
                    className={styles.expandCaret}
                    src={dropdownCaret}
                    draggable={false}
                />
            </div>
            <Submenu place="right">
                <MenuItem onClick={onOpenSecurity}>
                    <FormattedMessage
                        defaultMessage="扩展安全设置"
                        description="Open extension security panel"
                        id="wwh.menuBar.securityPanel"
                    />
                </MenuItem>
                <MenuItem onClick={onOpenNetwork}>
                    <FormattedMessage
                        defaultMessage="网络请求管理"
                        description="Open network request panel"
                        id="wwh.menuBar.networkPanel"
                    />
                </MenuItem>
            </Submenu>
        </MenuItem>
    );
};

WwhPanelsMenuComponent.propTypes = {
    isOpen: PropTypes.bool,
    onOpen: PropTypes.func,
    onClose: PropTypes.func,
    onOpenSecurity: PropTypes.func,
    onOpenNetwork: PropTypes.func
};

const WwhPanelsMenu = connect(
    state => ({
        isOpen: wwhSecurityMenuOpen(state)
    }),
    dispatch => ({
        onOpen: () => dispatch(openWwhSecurityMenu()),
        onClose: () => dispatch(closeWwhSecurityMenu())
    })
)(WwhPanelsMenuComponent);


const ExperimentalFeaturesMenuComponent = ({intl, isOpen, onOpen, onClose}) => {
    const isChinese = /^zh/i.test(intl.locale || '');
    const [blockTextEnabled, setBlockTextEnabled] = React.useState(() => {
        try { return localStorage.getItem(BLOCK_TEXT_ENABLED_KEY) === 'true'; } catch (e) { return false; }
    });
    const toggleBlockText = () => {
        const nextValue = !blockTextEnabled;
        try { localStorage.setItem(BLOCK_TEXT_ENABLED_KEY, nextValue ? 'true' : 'false'); } catch (e) { /* session only */ }
        setBlockTextEnabled(nextValue);
    };
    const [cleanupEnabled, setCleanupEnabled] = React.useState(() => {
        try {
            return localStorage.getItem(BLOCK_CLEANUP_ENABLED_KEY) === 'true';
        } catch (e) {
            return false;
        }
    });

    const toggleCleanup = () => {
        const nextValue = !cleanupEnabled;
        try {
            localStorage.setItem(BLOCK_CLEANUP_ENABLED_KEY, nextValue ? 'true' : 'false');
        } catch (e) {
            // The setting remains available for this session.
        }
        setCleanupEnabled(nextValue);
    };

    return (
        <MenuItem expanded={isOpen}>
            <div
                className={styles.option}
                onClick={() => (isOpen ? onClose() : onOpen())}
            >
                <span className={styles.submenuLabel}>{isChinese ? '实验性功能' : 'Experimental features'}</span>
                <img
                    className={styles.expandCaret}
                    src={dropdownCaret}
                    draggable={false}
                />
            </div>
            <Submenu place="right">
                <MenuItem onClick={toggleBlockText}>
                    <span>{isChinese ? '积木文本互转' : 'Block text import/export'}</span>
                    <span>{blockTextEnabled ? ' ✓' : ''}</span>
                </MenuItem>
                <MenuItem onClick={() => window.__wwhBlockTextTools && window.__wwhBlockTextTools.import()}>
                    <span>{isChinese ? '导入积木文本' : 'Import block text'}</span>
                </MenuItem>
                <MenuItem onClick={() => window.__wwhBlockTextTools && window.__wwhBlockTextTools.exportAll()}>
                    <span>{isChinese ? '导出当前角色积木' : 'Export this sprite’s blocks'}</span>
                </MenuItem>
                <MenuItem onClick={toggleCleanup}>
                    <span>{isChinese ? '清理多余积木' : 'Clean up unused blocks'}</span>
                    <span>{cleanupEnabled ? ' ✓' : ''}</span>
                </MenuItem>
            </Submenu>
        </MenuItem>
    );
};

ExperimentalFeaturesMenuComponent.propTypes = {
    intl: PropTypes.object,
    isOpen: PropTypes.bool,
    onOpen: PropTypes.func,
    onClose: PropTypes.func
};

const ExperimentalFeaturesMenu = connect(
    state => ({isOpen: experimentalMenuOpen(state)}),
    dispatch => ({
        onOpen: () => dispatch(openExperimentalMenu()),
        onClose: () => dispatch(closeExperimentalMenu())
    })
)(injectIntl(ExperimentalFeaturesMenuComponent));

const SettingsMenu = ({
    canChangeLanguage,
    canChangeTheme,
    isRtl,
    onClickDesktopSettings,
    onClickWwhSecurityPanel,
    onClickWwhNetworkPanel,
    onClickWwhDisplayPanel,
    onOpenCustomSettings,
    onRequestClose,
    onRequestOpen,
    settingsMenuOpen
}) => (
    <MenuLabel
        open={settingsMenuOpen}
        onOpen={onRequestOpen}
        onClose={onRequestClose}
    >
        <img
            src={settingsIcon}
            draggable={false}
            width={20}
            height={20}
        />
        <span className={styles.dropdownLabel}>
            <FormattedMessage
                defaultMessage="Settings"
                description="Settings menu"
                id="gui.menuBar.settings"
            />
        </span>
        <img
            src={dropdownCaret}
            draggable={false}
            width={8}
            height={5}
        />
        <MenuBarMenu
            className={menuBarStyles.menuBarMenu}
            open={settingsMenuOpen}
            place={isRtl ? 'left' : 'right'}
        >
            <MenuSection>
                {canChangeLanguage && <LanguageMenu onRequestCloseSettings={onRequestClose} />}
                {canChangeTheme && (
                    <React.Fragment>
                        <TWGuiThemeMenu />
                        <TWBlocksThemeMenu
                            onOpenCustomSettings={onOpenCustomSettings}
                        />
                        <TWAccentThemeMenu />
                    </React.Fragment>
                )}
                <MenuItem onClick={onClickWwhDisplayPanel}>
                    <FormattedMessage
                        defaultMessage="显示设置"
                        description="Open display settings panel"
                        id="wwh.menuBar.displayPanel"
                    />
                </MenuItem>
                <WwhPanelsMenu
                    onOpenSecurity={onClickWwhSecurityPanel}
                    onOpenNetwork={onClickWwhNetworkPanel}
                />
                <ExperimentalFeaturesMenu />
                {onClickDesktopSettings && <TWDesktopSettings onClick={onClickDesktopSettings} />}
            </MenuSection>
        </MenuBarMenu>
    </MenuLabel>
);

SettingsMenu.propTypes = {
    canChangeLanguage: PropTypes.bool,
    canChangeTheme: PropTypes.bool,
    isRtl: PropTypes.bool,
    onClickDesktopSettings: PropTypes.func,
    onOpenCustomSettings: PropTypes.func,
    onRequestClose: PropTypes.func,
    onRequestOpen: PropTypes.func,
    settingsMenuOpen: PropTypes.bool,
    onClickWwhSecurityPanel: PropTypes.func,
    onClickWwhNetworkPanel: PropTypes.func,
    onClickWwhDisplayPanel: PropTypes.func
};

export default SettingsMenu;