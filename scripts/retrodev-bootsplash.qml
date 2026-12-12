import QtQuick
import QtQuick.Window

Window {
    id: splash
    title: "RetroDev Studio · Iniciando"
    visible: true
    flags: Qt.Dialog | Qt.FramelessWindowHint | Qt.WindowStaysOnTopHint
    width: Math.min(860, screen.desktopAvailableWidth - 32,
                    (screen.desktopAvailableHeight - 32) * 860 / 466)
    height: Math.round(width * 466 / 860)
    color: colors.base

    readonly property var args: Qt.application.arguments
    readonly property string phasePath: args[args.length - 1]
    readonly property string phaseUrl: "file://" + phasePath.split("/").map(encodeURIComponent).join("/")
    // Match the base, panel, elevated, border, text, muted and accent tokens in studioAppearance.ts.
    readonly property var themes: ({
        "super-nintendo": { base: "#e8e7ee", panel: "#f6f5f9", elevated: "#dcd9e6", border: "#827890", text: "#292335", muted: "#5d536c", accent: "#654492" },
        "super-famicom": { base: "#e5e7e7", panel: "#f6f7f6", elevated: "#d7dcdb", border: "#78817f", text: "#232b2a", muted: "#505e5a", accent: "#205e9b" },
        "mega-drive-night": { base: "#101113", panel: "#1b1d20", elevated: "#303338", border: "#777b82", text: "#f4f4f3", muted: "#c3c5c8", accent: "#ebebe9" },
        "mega-drive-16bit": { base: "#151411", panel: "#24221e", elevated: "#36332b", border: "#81775f", text: "#f5f1e7", muted: "#cdc3af", accent: "#dfc386" }
    })
    readonly property var legacyThemes: ({
        "super-16": "super-nintendo", "portable": "super-famicom",
        "mega-drive": "mega-drive-night", "arcade": "mega-drive-16bit"
    })
    readonly property var colors: {
        const preference = args[args.length - 2];
        const theme = Object.prototype.hasOwnProperty.call(legacyThemes, preference)
                    ? legacyThemes[preference] : preference;
        return Object.prototype.hasOwnProperty.call(themes, theme) ? themes[theme] : themes["super-nintendo"];
    }
    readonly property var stages: ({
        check: ["Conferindo a versão local", "Preparando a abertura do Studio."],
        capacity: ["Conferindo o espaço e a memória", "A atualização começa quando houver margem no Deck."],
        build: ["Atualizando o Studio", "Compilando a versão de desenvolvimento. Isso pode levar alguns minutos."],
        editor: ["Abrindo o editor", "Carregando a interface do RetroDev Studio."],
        recover: ["Recuperando a abertura", "Tentando desenhar a janela pelo Wayland."],
        previous: ["Abrindo a versão anterior", "Carregando a última compilação disponível."]
    })
    property string phase: "check"
    property real sweep: 0

    function readPhase() {
        const request = new XMLHttpRequest();
        request.onreadystatechange = function () {
            if (request.readyState !== XMLHttpRequest.DONE)
                return;
            const stage = request.responseText.trim();
            if (Object.prototype.hasOwnProperty.call(stages, stage))
                splash.phase = stage;
        };
        request.open("GET", phaseUrl);
        request.send();
    }

    Timer {
        interval: 300
        repeat: true
        running: splash.visible
        triggeredOnStart: true
        onTriggered: splash.readPhase()
    }

    NumberAnimation on sweep {
        from: 0; to: 1; duration: 2400
        loops: Animation.Infinite
        running: splash.visible
    }

    Item {
        width: 860; height: 466
        anchors.centerIn: parent
        scale: splash.width / width
        focus: true
        Keys.onEscapePressed: splash.close()

        Rectangle {
            anchors.fill: parent
            color: splash.colors.base
            border.color: splash.colors.border
        }

        Image {
            x: 12; y: 12; width: 836; height: 310
            source: "retrodev-bootsplash.webp"
            fillMode: Image.PreserveAspectCrop
            clip: true
            Accessible.role: Accessible.Graphic
            Accessible.name: "Lume em close, da pintura de anime ao pixel art de 16 e de 8 bits"
        }

        Rectangle {
            x: 12; y: 322; width: 836; height: 132
            color: splash.colors.panel
        }

        Text {
            x: 28; y: 332
            text: "RetroDev Studio"
            color: splash.colors.text
            font.pixelSize: 30
            font.weight: Font.Bold
            font.letterSpacing: -0.6
        }
        Text {
            x: 29; y: 378; width: 668
            text: splash.stages[splash.phase][0]
            color: splash.colors.text
            font.pixelSize: 17
            font.weight: Font.DemiBold
        }
        Text {
            x: 29; y: 405; width: 682
            text: splash.stages[splash.phase][1]
            color: splash.colors.muted
            font.pixelSize: 14
            wrapMode: Text.WordWrap
        }

        Rectangle {
            x: 28; y: 439; width: 804; height: 4
            color: splash.colors.elevated
            clip: true
            Rectangle {
                x: -width + splash.sweep * (parent.width + width)
                width: 112; height: parent.height
                color: splash.colors.accent
            }
        }

        Rectangle {
            x: 746; y: 382; width: 86; height: 35
            radius: 3
            color: hover.hovered || activeFocus ? splash.colors.elevated : "transparent"
            border.color: activeFocus ? splash.colors.accent : splash.colors.border
            activeFocusOnTab: true
            Accessible.role: Accessible.Button
            Accessible.name: "Ocultar abertura"
            Accessible.onPressAction: splash.close()
            Keys.onSpacePressed: splash.close()
            Keys.onReturnPressed: splash.close()
            Text {
                anchors.centerIn: parent
                text: "Ocultar"
                color: splash.colors.text
                font.pixelSize: 14
            }
            HoverHandler { id: hover; cursorShape: Qt.PointingHandCursor }
            TapHandler { onTapped: splash.close() }
        }
    }
}
