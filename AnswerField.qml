import QtQuick
import QtQuick.Controls as Controls
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// A box for a short answer that grows with its text. Enter goes on to the next
// field, and Shift+Enter adds a line.
BorderSurface {
  id: root

  required property color foreground
  required property string fontFamily
  property alias text: input.text
  property string placeholder: ""
  readonly property alias input: input

  implicitHeight: Math.max(Style.space(40), input.implicitHeight)
  radius: Style.cornerRadius
  color: Style.controlFill(input.activeFocus, input.hovered, root.foreground, Commons.Color.accent)
  borderSpec: Border.controlSpec(input.activeFocus ? "focus" : "normal", root.foreground, Commons.Color.accent)

  Controls.TextArea {
    id: input
    anchors.fill: parent
    textFormat: TextEdit.PlainText
    wrapMode: TextEdit.Wrap
    activeFocusOnTab: true
    placeholderText: root.placeholder
    placeholderTextColor: Qt.darker(root.foreground, 1.6)
    color: root.foreground
    selectionColor: Style.selectionFillFor(root.foreground, Commons.Color.accent)
    selectedTextColor: root.foreground
    font.family: root.fontFamily
    font.pixelSize: Style.font.body
    padding: Style.spacing.controlPaddingX
    background: null
    Keys.priority: Keys.BeforeItem
    Keys.onPressed: function(event) {
      var enter = (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) && !(event.modifiers & Qt.ShiftModifier)
      if (enter && input.inputMethodComposing) return
      var back = event.key === Qt.Key_Backtab
      if (!enter && !back && event.key !== Qt.Key_Tab) return
      var next = input.nextItemInFocusChain(!back)
      if (next) next.forceActiveFocus(back ? Qt.BacktabFocusReason : Qt.TabFocusReason)
      event.accepted = true
    }
  }
}
