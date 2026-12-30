import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "PanelModel.js" as Model

// The week: what is happening now, the draft, the rundown and the questions.
Column {
  id: root

  required property var host // Panel.qml
  required property var strings
  readonly property var view: host.view
  readonly property bool hasWeek: view !== null && view.week !== null
  readonly property color foreground: host.contentForeground
  readonly property string fontFamily: host.contentFontFamily

  spacing: Style.space(14)

  function count(key, n) { return root.strings.tn(key, n).arg(Commons.I18n.formatNumber(n)) }

  function totals() {
    var t = root.view.totals
    var parts = [root.count("totals.commits", t.commits), root.count("totals.repos", t.repos)]
    if (t.pulls) parts.push(root.count("totals.pulls", t.pulls))
    return parts.join(" · ")
  }

  function sentText() {
    var text = root.strings.t(Model.sentKey(root.view.ai))
    return root.view.ai ? text.arg(root.view.ai.name) : text
  }

  component Body: Label {
    width: parent ? parent.width : 0
    color: root.foreground
    font.family: root.fontFamily
  }
  component Note: Body {
    opacity: 0.62
    font.pixelSize: Style.font.bodySmall
  }
  component Heading: Body {
    font.bold: true
    font.pixelSize: Style.font.subtitle
  }
  component Action: Button {
    focusable: true
    bordered: true
    foreground: root.foreground
    fontFamily: root.fontFamily
  }

  // ---- Nothing collected yet

  Note {
    visible: root.view === null
    text: root.host.errorText === "" ? root.strings.t("loading") : ""
  }
  Body { visible: root.view !== null && !root.hasWeek; text: root.strings.t("empty.text") }
  Note { visible: root.view !== null && (!root.hasWeek || !root.view.ai); text: root.view ? root.sentText() : "" }

  // ---- What is happening now

  Note {
    visible: root.hasWeek
    text: root.hasWeek ? root.totals() + (root.view.partial ? " · " + root.strings.t("partial") : "") : ""
  }

  Row {
    visible: root.host.working
    spacing: Style.space(8)
    Label {
      id: spinner
      text: "󰑐"
      color: Commons.Color.accent
      font.family: root.fontFamily
      transformOrigin: Item.Center
      RotationAnimation on rotation {
        from: 0; to: 360; duration: Style.duration(1200); loops: Animation.Infinite
        running: root.host.working && root.host.opened && !Style.reduceMotion
      }
    }
    Label {
      width: root.width - spinner.width - parent.spacing
      text: root.host.status && root.host.status.step ? String(root.host.status.step) : root.strings.t("loading")
      color: root.foreground
      font.family: root.fontFamily
    }
  }

  Column {
    visible: root.host.problem !== ""
    width: parent.width
    spacing: Style.space(8)
    Body { text: root.host.problem; color: Commons.Color.urgent }
    Action { text: root.strings.t("button.retry"); onClicked: root.host.retry() }
  }

  // ---- The draft

  BorderSurface {
    visible: root.hasWeek && root.view.draft !== null
    width: parent.width
    implicitHeight: draftColumn.implicitHeight + Style.space(24)
    height: implicitHeight
    radius: Style.cornerRadius
    color: Style.normalFillFor(root.foreground, Commons.Color.accent)
    borderSpec: Border.controlSpec("normal", root.foreground, Commons.Color.accent)

    Column {
      id: draftColumn
      readonly property var draft: root.hasWeek ? root.view.draft : null
      x: Style.space(12)
      y: Style.space(12)
      width: parent.width - Style.space(24)
      spacing: Style.space(8)

      Note {
        text: draftColumn.draft ? root.strings.t("draft.title").arg(Commons.I18n.formatNumber(root.view.drafts)) + " · " + root.count("draft.words", draftColumn.draft.words) : ""
      }
      Heading { text: draftColumn.draft ? draftColumn.draft.title || root.strings.t("draft.untitled") : "" }
      Note {
        visible: draftColumn.draft !== null && draftColumn.draft.gaps.length > 0
        text: draftColumn.draft ? root.count("draft.gaps", draftColumn.draft.gaps.length) : ""
      }
      Repeater {
        model: draftColumn.draft ? draftColumn.draft.gaps : []
        Note { required property string modelData; text: "•  " + modelData }
      }
      Note {
        readonly property int repeated: root.host.status && root.host.status.state === "draft" ? root.host.status.repeated || 0 : 0
        visible: repeated > 0
        text: root.count("draft.repeated", repeated)
      }
      Row {
        spacing: Style.space(8)
        Action { text: root.strings.t("button.open"); onClicked: root.host.edit(draftColumn.draft.path) }
        Action { text: root.strings.t(root.host.copied ? "button.copied" : "button.copy"); onClicked: root.host.copyDraft() }
      }
    }
  }

  // ---- The rundown

  Body { visible: root.hasWeek && root.view.repos.length === 0; text: root.strings.t("week.quiet") }

  Repeater {
    model: root.hasWeek ? root.view.repos : []

    Column {
      id: repo
      required property var modelData
      width: root.width
      spacing: Style.space(4)

      Item {
        width: parent.width
        height: name.implicitHeight
        Heading { id: name; width: parent.width - permission.width - Style.space(8); elide: Text.ElideMiddle; wrapMode: Text.NoWrap; text: repo.modelData.name }
        Note {
          id: permission
          width: implicitWidth
          anchors.right: parent.right
          anchors.baseline: name.baseline
          text: repo.modelData.article === "none" ? root.strings.t("repo.none") : repo.modelData.article === "some" ? root.strings.t("repo.some") : ""
        }
      }
      Body { visible: text !== ""; text: repo.modelData.summary }
      Repeater {
        model: repo.modelData.highlights.concat(repo.modelData.items)
        Note { required property string modelData; text: "•  " + modelData }
      }
      Note { visible: text !== ""; text: !root.view.writer || repo.modelData.sent === "all" ? "" : root.strings.t(repo.modelData.sent === "none" ? "repo.kept" : "repo.keptSome").arg(root.view.writer) }
      Note { visible: repo.modelData.more > 0; text: root.count("repo.more", repo.modelData.more) }
    }
  }

  Row {
    visible: root.view !== null
    spacing: Style.space(8)
    Action { visible: root.hasWeek && root.view.rundownPath !== null; text: root.strings.t("button.rundown"); onClicked: root.host.edit(root.view.rundownPath) }
    Action { visible: !root.host.working; text: root.strings.t("button.collect"); onClicked: root.host.collect() }
    Action { text: root.strings.t("button.repos"); onClicked: root.host.showSetup() }
  }

  // ---- The questions

  Note { visible: root.hasWeek && root.view.repos.length > 0 && !root.view.canDraft && root.view.ai !== null; text: root.strings.t("article.none") }

  Column {
    visible: root.hasWeek && root.view.canDraft
    width: parent.width
    spacing: Style.space(10)

    PanelSeparator { foreground: root.foreground }
    Heading { visible: questions.count > 0; text: root.strings.t("questions.title") }
    Note { visible: questions.count > 0; text: root.strings.t("questions.note") }

    Repeater {
      id: questions
      model: root.host.questions

      Column {
        id: question
        required property string modelData
        width: root.width
        spacing: Style.space(4)
        Body { text: question.modelData }
        AnswerField {
          width: parent.width
          foreground: root.foreground
          fontFamily: root.fontFamily
          placeholder: root.strings.t("questions.placeholder")
          Component.onCompleted: text = root.host.answers[question.modelData] || ""
          onTextChanged: root.host.answer(question.modelData, text)
        }
      }
    }

    Action {
      visible: !root.host.working
      text: root.strings.t(root.hasWeek && root.view.drafts > 0 ? "button.writeAgain" : "button.write")
      onClicked: root.host.write()
    }
  }
}
