import QtQuick
import qs.Commons
import qs.Ui

// The title, the scrolling page under it, and the keys that work everywhere.
FocusScope {
  id: root

  required property var host // Panel.qml
  required property var strings
  readonly property alias scroll: scroll

  implicitHeight: header.height + Style.space(12) + pages.implicitHeight + Style.space(10) + hint.height
  focus: true

  function scrollBy(distance) {
    scroll.contentY = Math.max(0, Math.min(scroll.contentHeight - scroll.height, scroll.contentY + distance))
  }

  // Keep whatever Tab reaches in sight.
  readonly property Item focused: Window.activeFocusItem
  onFocusedChanged: Qt.callLater(root.reveal)
  function reveal() {
    var item = root.focused
    if (!item || item === root || item.height > scroll.height) return
    for (var parent = item; parent && parent !== pages; ) parent = parent.parent
    if (!parent) return
    var top = item.mapToItem(pages, 0, 0).y - Style.space(12)
    var bottom = top + item.height + Style.space(24)
    if (top < scroll.contentY) root.scrollBy(top - scroll.contentY)
    else if (bottom > scroll.contentY + scroll.height) root.scrollBy(bottom - scroll.contentY - scroll.height)
  }

  Keys.onPressed: function(event) {
    if (event.key === Qt.Key_Escape) {
      if (root.host.page === "setup") root.host.showWeek()
      else root.host.close()
    } else if (event.key === Qt.Key_Down) root.scrollBy(Style.space(60))
    else if (event.key === Qt.Key_Up) root.scrollBy(-Style.space(60))
    else if (event.key === Qt.Key_PageDown) root.scrollBy(scroll.height * 0.9)
    else if (event.key === Qt.Key_PageUp) root.scrollBy(-scroll.height * 0.9)
    else if (event.key === Qt.Key_Tab || event.key === Qt.Key_Backtab) {
      var next = root.nextItemInFocusChain(event.key === Qt.Key_Tab)
      if (next) next.forceActiveFocus(Qt.TabFocusReason)
    } else return
    event.accepted = true
  }

  // Stays in place while the page scrolls.
  Item {
    id: header
    width: parent.width
    height: Math.max(title.implicitHeight, setup.implicitHeight)

    Label {
      id: title
      anchors.verticalCenter: parent.verticalCenter
      width: parent.width - setup.width - Style.space(12)
      text: root.host.weekTitle()
      color: root.host.contentForeground
      font.family: root.host.contentFontFamily
      font.pixelSize: Style.font.title
      font.bold: true
    }
    Button {
      id: setup
      readonly property bool inside: root.host.page === "setup"
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      focusable: true
      bordered: true
      foreground: root.host.contentForeground
      fontFamily: root.host.contentFontFamily
      text: root.strings.t(inside ? "button.back" : "button.setup")
      onClicked: inside ? root.host.showWeek() : root.host.showSetup()
    }
  }

  Flickable {
    id: scroll
    anchors.top: header.bottom
    anchors.topMargin: Style.space(12)
    anchors.bottom: hint.top
    anchors.bottomMargin: Style.space(10)
    width: parent.width
    contentWidth: width
    contentHeight: pages.implicitHeight
    clip: true
    boundsBehavior: Flickable.StopAtBounds

    Column {
      id: pages
      width: scroll.width

      WeekView { visible: root.host.page === "week"; width: parent.width; host: root.host; strings: root.strings }
      SetupView { visible: root.host.page === "setup"; width: parent.width; host: root.host; strings: root.strings }
    }
  }

  Label {
    id: hint
    anchors.bottom: parent.bottom
    width: parent.width
    text: root.strings.t("keys")
    color: root.host.contentForeground
    opacity: 0.45
    font.family: root.host.contentFontFamily
    font.pixelSize: Style.font.caption
  }
}
