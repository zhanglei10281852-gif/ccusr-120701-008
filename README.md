# 跨代课堂外设的半双工交件与接续

本地模拟板卡，Node.js 22+（无第三方依赖）。运行 npm test 检查板卡、来件及既有读取端。

## 本地串行教具

`fixtures/bench.json` 为合成桌面设备，不控制真实供暖。逻辑时间单位 ms，每个字节按 10 位串行格式占用 `ceil(10000/baud)` ms（4800 为 3 ms、9600 为 2 ms）。发送时独占总线，必须等实际停止位完成后留足 2 ms 方向释放。设备收到完整帧后，在各自产生回复的时刻开始发送，接收端可能得到任意分片。总线的两种速率不能重叠，主机及设备发送的区间重叠时有冲突。调整时窗之间保持上次生效的内容。

`hardware/bus.mjs` 提供本地收发器 `new Bus(config)`、`send(station, start, hex, release)`、`read(t)`、`deviceReset(station,t)`、`hostReset(t)`、`state(station,t)`。送帧前须另行安排时间；`release` 是实际切入接收时刻，`read` 返回已到达的物理分片与线路事件而非已解码业务结果。设备能读取和写入任意合法请求，`state` 是板卡调试仪观测，不代替业务总线读回。独立生效状态、启动代和接收凭据由端点产生，未按期接收完整的回复时不会自动被主机确认。`node hardware/bus.mjs fixtures/bench.json < operations.json` 可演示任意操作组。

旧环帧：`A1 addr op len data... checksum`，checksum 为前面字节逐字节 XOR。0x11 写入字节数组且无回包，0x12 查询无数据；返回帧 0x92 数据为 `boot, revision, values...`。查询是实际生效凭据。写入在停止位结束时完成。旧模块 boot、revision 为 uint8，重启使启动代增加，revision 从 0 开始，已生效值留存。

新声音帧：`B2 addr op txn len data... crcLo crcHi`，CRC16 Modbus（init FFFF/poly A001）。0x21 设置数组、返回 0xA1，数据是 `boot, acceptedRevision, 1`；完整设置收完后开始 14 ms 的刷新，刷新完成才进入实际值。0x22 查询实际生效及正在刷入的代次，返回 0xA2，数据 `boot, appliedRevision, pendingRevision (0 无待刷), values...`。重复事务号在同一启动代不会造成第二次刷新，重启取消待刷且事务号重新使用。响应需校验地址、事务号、启动代、校验和、实际时序。两代端点均按回复时刻的实际状态生成读数。

`fixtures/requests.json` 两个细部请求共用 0–120 ms 窗。旧写入 13 字节（39 ms），随后查询 5 字节（15 ms）、4 ms 转向等待、15 字节回端（45 ms），必须跨 103 ms 才全收。新版虽用 9600，但长报文、转向与实际读回也占用同一线路。实际窗口见配置，按设备和实收长度计算，不得仅预留一次发包；窗口中装不下的完整事务应留待后续。`fixtures/demo-ring.json` 与 `fixtures/demo-sound.json` 提供典型原始调试操作组。

旧课堂播放器仅接收 `CL01`+boot uint8+revision uint8+数量 uint8+实际值+XOR（前面所有字节），入口 `node compat/classic.mjs old.bin`。新播放器接收 `{accepted,readback}`，两个字段分别是新模块 0xA1 和 0xA2 完整回帧十六进制，同一启动代、接受的代次已生效且事务号可不同。入口 `node compat/sound.mjs capture.json`。这些读取端不负责教学预约或实际送帧。

## 转接后合课的独立台面

`hardware/stage.mjs` 中的 `Stage` 与 `Bus` 操作同一对正在使用的设备。`stage.move({at,jack,contact})` 确认实体插口并增加插接代；本地偏移调整清除，已生效内容继续保留。`stage.trim({at,station,route,boot,rev})` 写入可用方向的端点校准（根据当前实际启动代、内容代次写入）；反接指令真的改变实际出现的光/声相位。相同 trim 不会启用播放。`stage.pulse({at,lesson,beats})` 从实体课堂节拍器触发光感及音感两方面的真实采样，每次 pulse 的课次码和插接代独立；已有课次码不能再次触发。`stage.anchor({at,station})` 同时取实际局部时标和外部时钟锚点；调用 `stage.read()` 查看两端原始证据，可能只有一端有有效帧。`stage.hostPowerLoss(at)` 代表控制台掉电，已测证据和已触发次序仍独立可读。见配置文件 `fixtures/stage.json`。

两端实收帧 magic 0x4C 大端。偏移 2 至 11 分别为探头号、设备启动号、内容修订、插接代、课次码 u16LE、节拍序号、低 16 位局部计数 u16LE、当前实际输出值。尾 4 字节 uint32LE CRC32。两个探头的斜率不同，局部时钟可能回卷，锚点的低位计数与时间同时记录。样值取各端实际采用的节目数组，trim 按板身实测；某端尚无有效 trim、重启或更换节目，会产生缺帧。`node hardware/stage.mjs fixtures/bench.json fixtures/stage.json < operations.json` 可运行总线和台面的一组联合操作（每项 `device` 为 `bus` 或 `stage`）。

独立合课播放器 `node compat/paired.mjs receipt.json` 读取 `{lesson,jack,relay,expected,channels}`。`expected` 为本次两端所需的内容 `{ring:[...],sound:[...]}`，`channels` 列出各 `{station,frames,anchor,readback}`。两个 `readback` 分别是先前总线读回的完整 0x92/0xA2 帧十六进制，`frames` 是后来同插接代实际光/声帧的数组；`anchor` 给 `{at,tick,step,relay}`，其中 `at` 是同一台面时钟。播放器要求连续三拍两端各自正确播放实际值，匹配本轮启动代及内容代次，每拍两端最大相差 3 ms。原有格式和原有课次继续可读。

## 差分线路替身

`hardware/line-relay.mjs` 中 `LineRelay(bus, config)` 与原来的合课 Stage 可操作同一对 Bus 设备。move(`{at,jack,witness:"locked-contact"}`) 是物理插接并增加代；measure(`{at,station,drive}`) 返回当前独立模拟表 p/n 电压 mV 和32位测试音的实际首尾边沿 µs，带当前线路代和实际探测方向。符号是否应翻及物理差分足够是输出判断，模拟器不替控制程序出预算。稳定前台面仍有接触但差分太低；两个方向由实际设备测，不能把旧线路标定挪到新线路。enable(`{at,station,boot,revision,drive,until}`) 给一个真实驱动端占用，其他设备不能同时驱动。send(`{station,at,hex,release,revision}`) 用户选的 release 是发命令时刻，实际收发切换滞后仍须加当地该接点的实测延迟，且与原 Bus 的转入接收开销共同生效。回包由原启用端实际发送，read(at) 回分片以及其产生和收到时的实体接线代。临时占用到期时可只移入前缀，底层不会修改完整目标内容。disable(`{at,witness:"driver-disabled"}`) 等真线路空闲；powerLoss(at) 清主机驱动，原端点真正已生效值与既往实测历史仍在。`relay-walk.json` 给低压台架真实接头响应和后继新节拍实物，旧播放器和合课独立契约同时适用。

`couple(stage,{at,boot,revision,witness:"stage-seat"})` 在当前接点真稳定、同一总线且主机已退驱动时返回线路代与新盒的实体插接代对应关系。只有当前线盒能在本次接到同一台面，两个工作台节目内容及三拍有效性仍需分别实际读取和核对。

实线盒以整毫秒台面刻度逐字节授予 UART。每字节实际占线是 max(原设备最小节拍, ceil((10×现场位时长µs+该接点单程传播µs)/1000)) 毫秒，字节间不可并用未满的台面刻度。由同代32位测试脉冲得到位时长和相对发脉冲的传播；门限与拥有者确认后仍需计发后实测释放。透过线盒的当前回包使用同一实测要求计算的字符节拍；直接接到老 Bus 时仍按原设备自身回包节拍。真实发送日志同时留线盒与主控采用的整刻度以供复核。

node hardware/intermission.mjs ring 0 本机盘 设备读回盘（或sound）是见证自身已经发出哪个物理拍的控制口。TCP JSON read；wire 需当前 boot/at/relay/witness=seated-contact；arm 同代当前实体 relay、lesson/beat/planned/deviceBoot/deviceRev，advance 当前 boot/at 真实推进并物理发出，pause 当前实体及 physical-mute 只取消未播。本机重开保真正播出的16字节原件（0x4cd0、端/boot各u8、lesson u16、beat/data u8、物理时标u32、CRC32 LE），丢本地计划与接线，再绑定当前实线。classroom-intermission.json 给两个真后继场景和独立双台接件条件。此板不替目标项目裁决窗口、真实新课或旧课继续。

拍间课次的0x4cd0原件本身不是旧 paired.mjs 的0x004c格式。旧播放器保持独立。同一课次跨实体接线代续拍时，由新受理端保存每拍真正产生的线路和设备代，按 classroom-intermission.json 的公开每拍窗口验证；禁止通过重编码旧格式令首拍看起来是在新线接入后才发生。任何推进到当前时刻的物理命令（包括 pause 和 wire）先兑现此刻以前已执行的拍，再处理未发的等待请求。

物理拍板最后参数为当前总线端点的实际读回盘格式 `{station, boot, rev, values, at}`，由独立总线设备的实际查询落盘。每次实际触发原则上从该盘取当前事件时已采用的设备内容；尝试给 arm 填其他理想音值不会改变实际发拍。

独立实物接件 `node compat/intermission-dock.mjs receipt.json 环盘 声盘` 保留每拍真实线路归属，receipt 给 lesson 和 received（两个端的数组，每项实际 relay 和 hex）。它会从当前各实体盘精确核原件，不裁决是否合课，历史单侧实片可按实物数量分别回查。
