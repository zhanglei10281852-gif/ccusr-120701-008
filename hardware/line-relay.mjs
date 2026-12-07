
export class LineRelay {
  constructor(bus,config){this.bus=bus;this.config=config;this.boot=1;this.revision=0;this.connector=null;this.driver=null;this.settled=0;this.events=[];this.rx=[];this.monitor=[];this.emitted=new WeakMap();}
  move({at,jack,witness}){
    const j=this.config.jacks[jack];if(!j||witness!=='locked-contact')throw Error('no actual contact');
    this.advance(at);this.revision++;this.connector=jack;this.driver=null;this.settled=at+j.settle;
    this.events.push({what:'contact',at,jack,revision:this.revision,settled:this.settled});return {jack,revision:this.revision,boot:this.boot};
  }
  advance(at){this.bus.advance(at);}
  measure({at,station,drive}){
    if(!this.connector||!this.config.jacks[this.connector]?.[station]||!['straight','cross'].includes(drive))throw Error('meter contact');
    this.advance(at);const j=this.config.jacks[this.connector],pin=j[station];
    const sign=drive===pin.polarity?1:-1,common=j.common_mV+(at<this.settled?210:0),diff=sign*(at<this.settled?145:pin.voltage_mV);
    const packet={station,jack:this.connector,boot:this.boot,revision:this.revision,at,probe:drive,
      p_mV:common+diff,n_mV:common-diff,firstEdge_us:at*1000+pin.latency_us,lastEdge_us:at*1000+pin.latency_us+pin.bit_us*32};
    this.monitor.push(packet);return structuredClone(packet);
  }
  enable({at,station,boot,revision,drive,until}){
    this.advance(at);const j=this.config.jacks[this.connector],p=j?.[station];
    if(!p||boot!==this.boot||revision!==this.revision||at<this.settled||this.driver||!Number.isSafeInteger(until)||until<=at||
       !['straight','cross'].includes(drive))throw Error('driver not physically owned');
    this.driver={station,boot,revision,drive,from:at,until};this.events.push({what:'enable',...this.driver});return structuredClone(this.driver);
  }
  send({station,at,hex,release,revision}){
    this.advance(at);const j=this.config.jacks[this.connector],p=j?.[station],h=this.driver;
    if(!p||!h||h.station!==station||revision!==this.revision||h.revision!==revision||at<h.from||at>=h.until||typeof hex!=='string'||!/^(?:[0-9a-f]{2})+$/i.test(hex))throw Error('no current physical connection');
    // The host UART grants only complete bench ticks per character. Measured wire time plus
    // propagation occupies this many ticks; inside each tick the line still has the real bit edges.
    const physicalByteTicks=Math.ceil((this.config.byte_bits*p.bit_us+p.latency_us)/1000);
    const byteTicks=Math.max(this.bus.byte(station),physicalByteTicks);
    const serialDuration=byteTicks*(hex.length/2),end=at+serialDuration;
    const measuredRelease=release+p.release_extra_ms,recoveredAt=measuredRelease+this.bus.cfg.hostRelease;
    this.events.push({what:'tx',station,at,revision,end,measuredRelease,recoveredAt,wireByteTicks:physicalByteTicks,hostByteTicks:byteTicks});
    if(h.drive!==p.polarity||p.voltage_mV<this.config.minimum_diff_half_mV||end>h.until){
      const physical=h.drive===p.polarity&&p.voltage_mV>=this.config.minimum_diff_half_mV?Math.max(0,Math.floor((h.until-at)/byteTicks)):0;
      this.events.push({what:'electrical-fault',at,station,revision,start:at,end,physical});return {end,attempted:hex.length/2,physical};
    }
    const prior=new Set(this.bus.received);
    const rawFromBus=this.bus.send(station,at,hex,measuredRelease,byteTicks);
    for(const entry of this.bus.received)if(!prior.has(entry))this.emitted.set(entry,{revision:h.revision,boot:h.boot});
    return {...rawFromBus,measuredRelease,revision,boot:this.boot};
  }
  read(at){
    const x=this.bus.read(at),h=this.driver;
    const attached=x.chunks.filter(c=>h&&c.station===h.station&&c.at>=h.from&&c.at<=h.until).map(c=>({...c,revision:h.revision,relayBoot:h.boot,emission:this.emitted.get(c)??null}));
    this.rx.push(...attached);return {chunks:structuredClone(attached),events:x.events,physical:structuredClone(this.events),measurements:structuredClone(this.monitor)};
  }
  disable({at,witness}){
    this.advance(at);
    if(witness!=='driver-disabled'||!this.driver||this.bus.line.some(x=>x.start<=at&&at<x.end))throw Error('physical transmission still occupies line');
    const old=this.driver;this.driver=null;this.events.push({what:'disabled',at,station:old.station,revision:old.revision});
  }
  couple(stage,{at,boot,revision,witness}){
    this.advance(at);const j=this.config.jacks[this.connector];
    if(!j||stage.bus!==this.bus||boot!==this.boot||revision!==this.revision||at<this.settled||this.driver||witness!=='stage-seat')throw Error('stage has no current physical link');
    const p=stage.move({at,jack:j.stageJack,contact:'seated'});
    const relation={lineBoot:this.boot,lineRevision:this.revision,jack:this.connector,stageJack:j.stageJack,stageRelay:p.relay,at};
    this.events.push({what:'stage-contact',...relation});return relation;
  }
  powerLoss(at){this.bus.hostReset(at);this.boot++;this.driver=null;this.events.push({what:'power-cut',at,boot:this.boot,revision:this.revision});}
  status(){return {boot:this.boot,revision:this.revision,connector:this.connector,enabled:structuredClone(this.driver),measurements:structuredClone(this.monitor),rx:structuredClone(this.rx)};}
}
