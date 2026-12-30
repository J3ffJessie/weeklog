import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "PanelModel.js" as Model

// Which AI writes, how to reach it, and whether it may see private work.
Column {
  id: root

  required property var host // Panel.qml
  required property var strings
  readonly property var service: host.service
  readonly property color foreground: host.contentForeground
  readonly property string fontFamily: host.contentFontFamily

  visible: host.ai !== null
  spacing: Style.space(10)

  component Note: Label {
    width: parent ? parent.width : 0
    color: root.foreground
    opacity: 0.62
    font.family: root.fontFamily
    font.pixelSize: Style.font.bodySmall
  }
  component Action: Button {
    focusable: true
    bordered: true
    foreground: root.foreground
    fontFamily: root.fontFamily
  }
  // One line of text that is saved with Enter or the button.
  component Entry: Row {
    id: entry
    property alias text: field.text
    property alias placeholder: field.placeholderText
    property alias secret: field.password
    signal saved(string text)
    function save() {
      var text = field.text.trim()
      if (text === "") return
      if (field.password) field.text = "" // a key does not stay on the page
      entry.saved(text)
    }
    width: root.width
    spacing: Style.space(8)
    TextField {
      id: field
      width: parent.width - button.width - parent.spacing
      foreground: root.foreground
      font.family: root.fontFamily
      activeFocusOnTab: true
      onAccepted: entry.save()
    }
    Action { id: button; anchors.verticalCenter: field.verticalCenter; text: root.strings.t("button.save"); onClicked: entry.save() }
  }
  component ModelPicker: SearchableDropdown {
    width: root.width
    foreground: root.foreground
    fontFamily: root.fontFamily
    options: root.host.models
    triggerLabel: value !== "" ? value : root.service && root.service.defaultModel ? root.strings.t("ai.defaultModel").arg(root.service.name) : root.strings.t("ai.choose")
  }

  Label { text: root.strings.t("ai.title"); color: root.foreground; font.family: root.fontFamily; font.bold: true; font.pixelSize: Style.font.subtitle }
  Note { text: root.strings.t("ai.text") }

  Dropdown {
    width: root.width
    showLabel: false
    foreground: root.foreground
    fontFamily: root.fontFamily
    value: root.host.ai && root.host.ai.use ? root.host.ai.use : "none"
    options: [{ value: "none", label: root.strings.t("ai.none") }].concat((root.host.ai ? root.host.ai.services : []).map(function(s) {
      return { value: s.id, label: s.local ? root.strings.t("ai.onlyHere").arg(s.name) : s.name }
    }))
    onChanged: function(value) { root.host.setAi(["use", value], "") }
  }

  Note { visible: text !== ""; text: root.service && ["codex", "gemini", "openrouter", "custom"].indexOf(root.service.id) >= 0 ? root.strings.t("ai.terms." + root.service.id) : "" }

  Entry {
    visible: root.service !== null && root.service.editableUrl
    placeholder: root.strings.t("ai.url")
    text: root.service ? root.service.url : ""
    onSaved: function(text) { root.host.setAi(["set", "--url", text], "") }
  }

  Entry {
    visible: root.service !== null && root.service.takesKey && root.service.url !== ""
    secret: true
    placeholder: root.strings.t("ai.key")
    onSaved: function(text) { root.host.setAi(["key"], text) }
  }
  Note {
    visible: root.service !== null && root.service.takesKey && root.service.url !== ""
    text: !root.service ? "" : root.service.keyProblem ? root.service.keyProblem : root.service.hasKey ? root.strings.t("ai.keySaved") : root.strings.t("ai.keyNote").arg(root.service.host)
  }
  Action { visible: root.service !== null && root.service.hasKey === true; text: root.strings.t("button.remove"); onClicked: root.host.setAi(["key", "--remove"], "") }

  // Some services do not list their models; then the name is typed.
  ModelPicker {
    visible: root.host.models.length > 0
    label: root.strings.t("ai.model")
    value: root.service && root.service.model ? root.service.model : ""
    onChanged: function(value) { root.host.setAi(["set", "--model", value], "") }
  }
  ModelPicker {
    visible: root.host.models.length > 0
    label: root.strings.t("ai.articleModel")
    value: root.service && root.service.articleModel ? root.service.articleModel : ""
    onChanged: function(value) { root.host.setAi(["set", "--article-model", value], "") }
  }
  Entry {
    visible: root.service !== null && root.host.models.length === 0 && root.service.editableUrl && root.service.url !== ""
    placeholder: root.strings.t("ai.typeModel")
    text: root.service && root.service.model ? root.service.model : ""
    onSaved: function(text) { root.host.setAi(["set", "--model", text], "") }
  }

  SwitchRow {
    visible: root.service !== null && !root.service.local
    foreground: root.foreground
    fontFamily: root.fontFamily
    title: root.strings.t("ai.private")
    note: root.service ? root.strings.t("ai.privateNote").arg(root.service.id === "custom" && root.service.host ? root.service.host : root.service.name) : ""
    checked: root.service !== null && root.service.private
    onToggled: root.host.setAi(["private", root.service.private ? "off" : "on"], "")
  }
  Note { visible: root.service !== null && root.service.local; text: root.service ? root.strings.t("sent.local").arg(root.service.name) : "" }

  Action {
    visible: root.service !== null && (!!root.service.model || root.service.defaultModel) && Model.canList(root.service)
    text: root.strings.t(root.host.aiCheck === "working" ? "ai.checking" : root.host.aiCheck === "done" ? "ai.checked" : "ai.check")
    onClicked: if (root.host.aiCheck !== "working") root.host.checkAi()
  }
  PanelSeparator { foreground: root.foreground }
}
