import QtQuick
import qs.Commons

// Text that is always shown as written, never read as markup.
Text {
  textFormat: Text.PlainText
  wrapMode: Text.Wrap
  font.pixelSize: Style.font.body
}
