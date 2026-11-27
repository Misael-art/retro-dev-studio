#!/usr/bin/env bash
# Invoked inside the emulator's admitted scope. Keep the ordinary pad launcher.
set -u
java="$RDS_SMS_FORGE/.runtime/bin/java"
[[ -x $java ]] || java=java
compile_observer() {
  local known=db185a1ed0af3bdab5ebdeb254612d02d3848bac155dbc89333d1b04e21c371d
  [[ $(sha256sum Emulicious.jar | cut -d' ' -f1) == "$known" ]] || return 1
  mkdir -p classes || return 1
  if command -v javac >/dev/null; then
    javac --release 17 -proc:none -classpath Emulicious.jar -d classes SmsSessionObserver.java || return 1
  else
    local bridge="$RDS_SMS_FORGE/out/session_bridge"
    "$java" -Xmx192m -XX:ActiveProcessorCount=1 -jar "$bridge/runtime/ecj.jar" \
      --system "$bridge/java-system" -17 -proc:none -classpath Emulicious.jar -d classes SmsSessionObserver.java || return 1
  fi
  "$java" -Xmx64m -cp classes:Emulicious.jar SmsSessionObserver
}
if compile_observer; then
  export JDK_JAVA_OPTIONS="${JDK_JAVA_OPTIONS:-} -javaagent:studio-observer.jar"
else
  echo 'Telemetria indisponível. Confira o Emulicious e o compilador Java compatível no log da sessão.' > observer-unavailable
fi
touch admitido
exec "$@"
