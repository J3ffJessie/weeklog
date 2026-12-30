import QtQuick
import qs.Commons
import qs.Ui

// A line with a switch. ToggleSwitch has no keyboard handling of its own.
Item {
  id: row

  required property color foreground
  required property string fontFamily
  property string title: ""
  property string note: ""
  property bool checked: false
  property bool available: true
  signal toggled()

  width: parent ? parent.width : 0
  height: Math.max(names.implicitHeight, toggle.implicitHeight)
  activeFocusOnTab: available
  Keys.onPressed: function(event) {
    if (event.key !== Qt.Key_Space && event.key !== Qt.Key_Return && event.key !== Qt.Key_Enter) return
    row.toggled()
    event.accepted = true
  }

  Column {
    id: names
    anchors.verticalCenter: parent.verticalCenter
    width: parent.width - toggle.width - Style.space(12)
    Label { width: parent.width; wrapMode: Text.NoWrap; elide: Text.ElideMiddle; text: row.title; color: row.foreground; font.family: row.fontFamily }
    Label { width: parent.width; visible: text !== ""; text: row.note; color: row.foreground; opacity: 0.62; font.family: row.fontFamily; font.pixelSize: Style.font.bodySmall }
  }
  ToggleSwitch {
    id: toggle
    visible: row.available
    anchors.right: parent.right
    anchors.verticalCenter: parent.verticalCenter
    checked: row.checked
    hasCursor: row.activeFocus
    foreground: row.foreground
    onToggled: row.toggled()
  }
}
