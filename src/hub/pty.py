#!/usr/bin/env python3
# A program in a terminal of its own, for a hub that has none to give it: Node cannot open a
# pseudo-terminal by itself. Runs the command given as arguments, in a terminal of the size
# given first; writes what the program prints to stdout as it comes; reads frames on stdin:
# one byte for the kind, four for the length (big-endian), then that many bytes.
#   d: keys for the program          r: a new size, as b"cols,rows"
# Ends when the program ends or stdin closes (the program is then hung up on).
import fcntl, os, select, signal, struct, sys, termios

def size(fd, cols, rows):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", max(1, rows), max(1, cols), 0, 0))

def main():
    cols, rows, argv = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3:]
    master, slave = os.openpty()
    size(master, cols, rows)
    pid = os.fork()
    if pid == 0:
        os.setsid()
        fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
        for fd in (0, 1, 2):
            os.dup2(slave, fd)
        os.close(master)
        if slave > 2:
            os.close(slave)
        os.execvp(argv[0], argv)
    os.close(slave)
    out, pending = sys.stdout.buffer, b""
    try:
        while True:
            ready, _, _ = select.select([master, 0], [], [])
            if master in ready:
                try:
                    data = os.read(master, 65536)
                except OSError:
                    data = b""
                if not data:
                    break
                out.write(data)
                out.flush()
            if 0 in ready:
                data = os.read(0, 65536)
                if not data:
                    break
                pending += data
                while len(pending) >= 5:
                    n = struct.unpack(">I", pending[1:5])[0]
                    if len(pending) < 5 + n:
                        break
                    kind, body, pending = pending[0:1], pending[5:5 + n], pending[5 + n:]
                    if kind == b"d":
                        os.write(master, body)
                    elif kind == b"r":
                        c, r = body.decode().split(",")
                        size(master, int(c), int(r))
    finally:
        try:
            os.kill(pid, signal.SIGHUP)
        except OSError:
            pass

main()
