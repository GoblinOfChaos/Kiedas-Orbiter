# Shows one picture on the current display with a fixed window title ('reward-fixture'),
# then exits after N seconds. The fixed title lets the test rig grab this exact window
# for the xcap Window route. Takes an optional mode argument: "window" (default) shows
# a normal window sized to the picture at +0+0, the way an XWayland game window appears.
import sys
from PySide6.QtWidgets import QApplication, QLabel
from PySide6.QtGui import QPixmap
from PySide6.QtCore import QTimer, Qt
app = QApplication(sys.argv)
label = QLabel()
pixmap = QPixmap(sys.argv[1])
label.setPixmap(pixmap)
label.setAlignment(Qt.AlignCenter)
# Fixed title + exact picture size so the window-grab route captures the whole known
# picture at its native size, wherever KWin places it.
label.setWindowTitle('reward-fixture')
label.setFixedSize(pixmap.size())
# No title bar and no frame, like the real full-screen game: otherwise the whole-screen
# picture shows the icons about 28 pixels lower than the app expects (found 2026-11-13).
label.setWindowFlags(Qt.FramelessWindowHint)
label.show()
label.move(0, 0)
QTimer.singleShot(int(sys.argv[2]) * 1000, app.quit)
app.exec()
