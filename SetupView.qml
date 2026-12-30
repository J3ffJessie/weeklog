import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "PanelModel.js" as Model

// The AI, writing samples, the weekly schedule, and which repos may feed articles.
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

  component Heading: Note { opacity: 1; font.bold: true; font.pixelSize: Style.font.subtitle }

  function when(date, format) { return date.toLocaleString(Qt.locale(Commons.I18n.formatLocale), format) }
  // 4 January 2026 was a Sunday, which is day 0.
  function scheduleTitle(s) { return root.strings.t("schedule.title").arg(root.when(new Date(2026, 0, 4 + s.day, s.hour), "dddd")).arg(root.when(new Date(2026, 0, 4, s.hour), "HH:mm")) }

  Note { visible: root.host.errorText !== ""; text: root.host.errorText; color: Commons.Color.urgent; opacity: 1 }

  AiSetup { width: root.width; host: root.host; strings: root.strings }

  Heading { visible: root.host.samples !== null; text: root.strings.t("samples.title") }
  Note { visible: root.host.samples !== null; text: root.strings.t("samples.text") }
  Note {
    visible: root.host.samples !== null
    text: !root.host.samples ? "" : root.host.samples.files.length ? root.strings.t("samples.using").arg(root.host.samples.files.map(function(f) { return f.name }).join(", ")) : root.strings.t("samples.empty")
  }
  Note { visible: root.host.samples !== null && root.host.samples.skipped.length > 0; text: root.host.samples ? root.strings.t("samples.skipped").arg(root.host.samples.skipped.join(", ")) : "" }
  Button {
    visible: root.host.samples !== null
    focusable: true
    bordered: true
    foreground: root.foreground
    fontFamily: root.fontFamily
    text: root.strings.t("button.samples")
    onClicked: root.host.openSamples()
  }

  SwitchRow {
    foreground: root.foreground
    fontFamily: root.fontFamily
    visible: root.host.schedule !== null
    title: root.host.schedule ? root.scheduleTitle(root.host.schedule) : ""
    note: root.host.schedule && root.host.schedule.next ? root.strings.t("schedule.next").arg(root.when(new Date(root.host.schedule.next), "d MMMM HH:mm")) : root.strings.t("schedule.note")
    checked: root.host.schedule !== null && root.host.schedule.on
    onToggled: root.host.toggleSchedule()
  }
  SwitchRow {
    foreground: root.foreground
    fontFamily: root.fontFamily
    visible: root.host.schedule !== null && root.host.schedule.on
    title: root.strings.t("schedule.article")
    note: root.strings.t("schedule.articleNote")
    checked: root.host.schedule !== null && root.host.schedule.article === true
    onToggled: root.host.toggleWeeklyArticle()
  }

  Heading { text: root.strings.t("setup.repos") }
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

    SwitchRow {
      foreground: root.foreground
      fontFamily: root.fontFamily
      required property var modelData
      title: modelData.name
      available: modelData.setting !== "ignored"
      note: available ? root.strings.t("visibility." + modelData.visibility) : root.strings.t("setup.ignored")
      checked: Model.feedsArticle(modelData)
      onToggled: root.host.toggleRepo(modelData)
    }
  }
}
