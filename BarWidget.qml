import QtQuick
import Quickshell
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "PanelModel.js" as Model

// The bar icon. It lights up when there is a new rundown or draft to read, and
// opens the panel.
BarWidget {
  id: root

  readonly property string home: Quickshell.env("WEEKLOG_HOME") || (Quickshell.env("XDG_DATA_HOME") || Quickshell.env("HOME") + "/.local/share") + "/weeklog"
  property var status: Model.parseStatus(statusFile.text)
  readonly property string iconState: Model.iconState(root.status)

  // What the shell needs to open and close this widget's panel by its ID.
  readonly property var panel: loader.item
  readonly property bool opened: panel ? panel.opened === true : false
  readonly property bool popoutSwitchClosing: panel ? panel.popoutSwitchClosing === true : false
  function open() { if (panel) panel.open() }
  function close() { if (panel) panel.close() }
  function closeForPopoutSwitch() { if (panel) panel.closeForPopoutSwitch() }

  // The icon takes one slot along the bar and fills its thickness, so on a left
  // or right bar the two swap. It never changes size, whatever fixedEdge is.
  implicitWidth: root.vertical ? root.barSize : Style.bar.iconSlot
  implicitHeight: root.vertical ? Style.bar.iconSlot : root.barSize

  function inject() {
    if (!panel) return
    panel.bar = root.bar
    panel.moduleName = root.moduleName
    panel.settings = root.settings
    panel.anchorItem = button
    panel.hostWidget = root
    panel.status = Qt.binding(function() { return root.status })
  }
  onBarChanged: inject()
  onSettingsChanged: inject()

  Commons.Translations { id: strings; directory: Qt.resolvedUrl("i18n") }
  Commons.WatchedFile { id: statusFile; path: root.home + "/status.json" }

  Loader {
    id: loader
    source: Qt.resolvedUrl("Panel.qml")
    visible: false
    onLoaded: root.inject()
  }

  // For the installer and the live check. The build is the folder this file was
  // loaded from, since the shell can go on running code it has cached.
  Commons.ShellIpc {
    target: root.moduleName

    // They return text because qmllint fails, without a message, on void here.
    function open(): string { root.open(); return "ok" }
    function close(): string { root.close(); return "ok" }
    function toggle(): string { return root.opened ? close() : open() }
    function status(): string {
      var panel = root.panel
      return JSON.stringify({ build: panel ? panel.folder.split("/").pop() : "", opened: root.opened, icon: root.iconState,
        page: panel ? panel.page : "", loaded: panel ? panel.view !== null : false, problem: panel ? panel.problem : "" })
    }
  }

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    text: root.iconState === "working" ? "󰦖" : root.iconState === "problem" ? "󰗖" : root.iconState === "ready" ? "󱀁" : "󱀄"
    active: root.iconState === "ready" || root.iconState === "problem"
    activeColor: root.iconState === "ready" ? Commons.Color.accent : root.bar ? root.bar.urgent : Commons.Color.urgent
    dimmed: root.iconState === "empty"
    tooltipText: strings.t("icon." + root.iconState)
    onPressed: root.opened ? root.close() : root.open()
  }
}
