import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "PanelModel.js" as Model

// Which repos may feed articles.
Column {
  id: root

  required property var host // Panel.qml
  required property var strings
  readonly property var repos: host.repos
  readonly property color foreground: host.contentForeground
  readonly property string fontFamily: host.contentFontFamily

  spacing: Style.space(10)

  component Note: Label {
    width: parent ? parent.width : 0
    color: root.foreground
    opacity: 0.62
    font.family: root.fontFamily
    font.pixelSize: Style.font.bodySmall
  }

  Note { text: root.strings.t("setup.text") }
  Note { text: root.strings.t("setup.later") }
  Note { visible: root.repos === null && root.host.errorText === ""; text: root.strings.t("loading") }
  Note { visible: root.repos !== null && root.repos.length === 0; text: root.strings.t("setup.none") }
  Repeater {
    model: root.host.repoWarnings
    Note { required property string modelData; text: modelData; color: Commons.Color.urgent; opacity: 1 }
  }

  Repeater {
    model: root.repos || []

    // ToggleSwitch has no keyboard handling of its own.
    Item {
      id: row
      required property var modelData
      readonly property bool ignored: modelData.setting === "ignored"
      width: root.width
      height: Math.max(names.implicitHeight, toggle.implicitHeight)
      activeFocusOnTab: !ignored
      Keys.onPressed: function(event) {
        if (event.key !== Qt.Key_Space && event.key !== Qt.Key_Return && event.key !== Qt.Key_Enter) return
        root.host.toggleRepo(row.modelData)
        event.accepted = true
      }

      Column {
        id: names
        anchors.verticalCenter: parent.verticalCenter
        width: parent.width - toggle.width - Style.space(12)
        Label { width: parent.width; wrapMode: Text.NoWrap; elide: Text.ElideMiddle; text: row.modelData.name; color: root.foreground; font.family: root.fontFamily }
        Note { text: row.ignored ? root.strings.t("setup.ignored") : root.strings.t("visibility." + row.modelData.visibility) }
      }
      ToggleSwitch {
        id: toggle
        visible: !row.ignored
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        checked: Model.feedsArticle(row.modelData)
        hasCursor: row.activeFocus
        foreground: root.foreground
        onToggled: root.host.toggleRepo(row.modelData)
      }
    }
  }

  Button {
    focusable: true
    bordered: true
    foreground: root.foreground
    fontFamily: root.fontFamily
    text: root.strings.t("button.back")
    onClicked: root.host.showWeek()
  }
}
