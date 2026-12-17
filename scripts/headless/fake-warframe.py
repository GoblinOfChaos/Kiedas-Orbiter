# Stand-in for the Warframe game process, used only by real-app-check.sh memory-read.
# It is started under the name "Warframe.x64.exe" (a link to python), so the app's process search finds it,
# and it keeps log text in ordinary memory the way the game does. The app's memory reader must find and read it.
# Usage: Warframe.x64.exe fake-warframe.py <fake-game-folder>
import ctypes, sys, time

G = sys.argv[1]
SIZE = 256 * 1024
buf = ctypes.create_string_buffer(SIZE)
cursor = 0

def append(data):
    global cursor
    data = data[: SIZE - cursor]
    buf[cursor:cursor + len(data)] = data
    cursor += len(data)

append(open(G + '/EE.log', 'rb').read())  # the first real log lines, so the buffer looks like a real log
print('READY address=%d size=%d' % (ctypes.addressof(buf), SIZE), flush=True)
last = ''
while True:
    try:
        cmd = open(G + '/mem-cmd').read().strip()
    except OSError:
        cmd = ''
    if cmd and cmd != last:
        last = cmd
        for name in cmd.split(','):
            append(open(G + '/' + name, 'rb').read())
        print('APPENDED ' + cmd, flush=True)
    time.sleep(0.2)
