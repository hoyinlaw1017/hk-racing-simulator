// ============================================================
// 香江駿馬 - 2.5D HTML5 Canvas 賽事渲染引擎 (renderer.js)
// 支援：沙田草地日賽、跑馬地夜賽、沙田全天候泥地、動態馬匹與綵衣
// ============================================================

const HKRaceRenderer = (() => {
  const PIXELS_PER_METER = 18.5; // 視覺速度感比例

  class RaceRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.cameraX = 0; // 畫面基準對應的賽道距離 (米)
      this.viewMode = 'side'; // 'side' | 'fpv' (騎師第一人稱視角)
      this.sideCamYOffset = 0;
      this.lastSideIsHomeCam = null;
      this.camCutFlashTimer = 0;
      this.camCutLabel = '';
      this.sideOrientation = { dir: -1, innerAtTop: true, isHomeCam: true, stageTag: '最後直路' };
      this.fpvRoll = 0;
      this.fpvCurve = 0;
      this.fpvGateOpenAnim = 0;
      this.skylineBuildings = this._generateSkyline();
      this.stars = Array.from({ length: 55 }, () => ({
        x: Math.random(),
        y: Math.random() * 0.32,
        r: Math.random() * 1.6 + 0.5,
        twinkle: Math.random() * Math.PI * 2
      }));
    }

    setViewMode(mode) {
      const next = (mode === 'fpv' || mode === 'chase' || mode === 'side') ? mode : 'side';
      if (next !== this.viewMode) {
        this.viewMode = next;
        this._snapCamera = true;
      }
    }

    snapCamera() {
      this._snapCamera = true;
    }

    getViewMode() {
      return this.viewMode;
    }

    getSideViewOrientation() {
      return this.sideOrientation;
    }

    // 依焦點馬匹位置決定真實香港電視直播鏡頭：對面直路(左→右，內欄在下) vs 最後直路(右→左，內欄在上)
    _getSideCameraState(race, focusX) {
      const p = this._getTrackProfile(race.venue, race.distance);
      const rem = Math.max(0, race.distance - focusX);
      const s = ((rem % p.lapLen) + p.lapLen) % p.lapLen;
      const s1 = p.straightLen;
      const s2 = s1 + p.homeBendLen;
      const s3 = s2 + p.backStraightLen;
      const sHomeApex = s1 + p.homeBendLen * 0.5;
      const sFirstApex = s3 + p.firstBendLen * 0.5;

      const isHomeCam = p.isStraight || rem <= 0 || s <= sHomeApex || s > sFirstApex;
      const dir = isHomeCam ? -1 : 1; // -1 = 右→左 (最後直路), +1 = 左→右 (對面直路)
      const innerAtTop = isHomeCam;   // 最後直路內欄在上方(靠內場)；對面直路內欄在下方(靠內場)

      let stageTag = '最後直路';
      let inBend = false;
      if (p.isStraight) {
        stageTag = '⚡ 千米直路賽';
      } else if (rem <= 0) {
        stageTag = '🏁 衝過終點';
      } else if (isHomeCam) {
        if (s <= s1) stageTag = rem > p.lapLen ? '🏇 經看台前直路' : '🔥 最後直路';
        else if (s <= sHomeApex) { stageTag = '🔄 轉出最後大彎'; inBend = true; }
        else { stageTag = '🔄 轉入首彎'; inBend = true; }
      } else {
        if (s <= s2) { stageTag = '🔄 轉入最後大彎'; inBend = true; }
        else if (s <= s3) stageTag = '🏇 對面直路';
        else { stageTag = '🔄 轉出首彎'; inBend = true; }
      }

      return { dir, innerAtTop, isHomeCam, inBend, stageTag, profile: p, s1, s2, s3, sHomeApex, sFirstApex };
    }

    _sideWorldToScreenX(wx, W, dir) {
      return dir > 0
        ? (wx - this.cameraX) * PIXELS_PER_METER
        : W - (wx - this.cameraX) * PIXELS_PER_METER;
    }

    _sideScreenToWorldX(sx, W, dir) {
      return dir > 0
        ? this.cameraX + sx / PIXELS_PER_METER
        : this.cameraX + (W - sx) / PIXELS_PER_METER;
    }

    // 計算橫向視角於任意世界距離 wx 的真實彎道弧線垂直偏移 (像素)
    // 最後直路鏡頭(內欄在上)：彎道向上方內場彎曲 (dy <= 0)；對面直路鏡頭(內欄在下)：彎道向下方內場彎曲 (dy >= 0)！
    _sideBendOffsetY(wx, race, camState, H) {
      const p = camState.profile;
      if (p.isStraight) return 0;
      const remW = race.distance - wx;
      if (remW <= 0) return 0; // 過終點後直路收韁保持平直

      const sw = ((remW % p.lapLen) + p.lapLen) % p.lapLen;
      const { s1, s2, s3 } = camState;
      const amp = Math.min(72, H * 0.18);

      if (camState.isHomeCam) {
        if (sw > s1 && sw <= s2) {
          const u = Math.min(1.25, (sw - s1) / Math.max(1, p.homeBendLen * 0.5));
          return -amp * u * u;
        }
        if (sw > s3) {
          const u = Math.min(1.25, (p.lapLen - sw) / Math.max(1, p.firstBendLen * 0.5));
          return -amp * u * u;
        }
        return 0;
      } else {
        if (sw > s1 && sw <= s2) {
          const u = Math.min(1.25, (s2 - sw) / Math.max(1, p.homeBendLen * 0.5));
          return amp * u * u;
        }
        if (sw > s3) {
          const u = Math.min(1.25, (sw - s3) / Math.max(1, p.firstBendLen * 0.5));
          return amp * u * u;
        }
        return 0;
      }
    }

    _generateSkyline() {
      const buildings = [];
      let x = 0;
      for (let i = 0; i < 45; i++) {
        const w = 26 + Math.random() * 44;
        const h = 45 + Math.random() * 115;
        const hasSpire = Math.random() < 0.22;
        const hue = 210 + Math.random() * 25;
        const windows = [];
        for (let wy = 8; wy < h - 10; wy += 9) {
          for (let wx = 5; wx < w - 7; wx += 8) {
            if (Math.random() < 0.62) {
              windows.push({ wx, wy, warm: Math.random() < 0.7 });
            }
          }
        }
        buildings.push({ x, w, h, hasSpire, hue, windows });
        x += w + 4 + Math.random() * 10;
      }
      return { list: buildings, totalWidth: x };
    }

    resize() {
      const parent = this.canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = parent.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      this.canvas.width = Math.round(rect.width * dpr);
      this.canvas.height = Math.round(rect.height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.width = rect.width;
      this.height = rect.height;
    }

    render(engine) {
      if (!this.width || !this.height) this.resize();
      if (!this.width || !this.height) return;
      if (this.viewMode === 'fpv' && engine.mode === 'jockey' && !engine.isReplay) {
        this._renderFirstPerson(engine);
        return;
      }
      if (this.viewMode === 'chase') {
        this._renderThirdPersonChase(engine);
        return;
      }
      const ctx = this.ctx;
      const W = this.width;
      const H = this.height;
      const race = engine.race;
      const venue = race.venue;

      // 更新鏡頭位置 (重播模式優先跟隨選定焦點馬；實戰騎師模式跟隨玩家座騎)
      let focusRunner = null;
      if (engine.isReplay) {
        if (engine.cameraTargetNum) {
          focusRunner = engine.runners.find(r => r.horse.number === engine.cameraTargetNum);
        }
      } else if (engine.mode === 'jockey' && typeof engine.getPlayerRunner === 'function') {
        focusRunner = engine.getPlayerRunner();
      } else if (engine.cameraTargetNum) {
        focusRunner = engine.runners.find(r => r.horse.number === engine.cameraTargetNum);
      }
      if (!focusRunner) focusRunner = engine.getLeader();
      if (!focusRunner) return;

      // 依焦點馬匹於真實環形跑道上的位置決定直播鏡頭方向、彎道弧線與內外欄朝向！
      const camState = this._getSideCameraState(race, focusRunner.x);
      this.sideOrientation = {
        dir: camState.dir,
        innerAtTop: camState.innerAtTop,
        isHomeCam: camState.isHomeCam,
        stageTag: camState.stageTag
      };

      // 彎道頂點自然切換直播機位（由對面直路鏡頭切換至最後直路鏡頭，附帶 0.32s 電視轉場提示）
      if (engine.phase === 'countdown') {
        this.lastSideIsHomeCam = camState.isHomeCam;
        this.camCutFlashTimer = 0;
      } else if (this.lastSideIsHomeCam !== null && this.lastSideIsHomeCam !== camState.isHomeCam) {
        this.lastSideIsHomeCam = camState.isHomeCam;
        this.camCutFlashTimer = 0.36;
        this.camCutLabel = camState.isHomeCam ? '📺 切換最後直路鏡頭（右 → 左）' : '📺 切換對面直路鏡頭（左 → 右）';
        this._snapCamera = true;
      } else if (this.lastSideIsHomeCam === null) {
        this.lastSideIsHomeCam = camState.isHomeCam;
      }
      if (this.camCutFlashTimer > 0) {
        this.camCutFlashTimer = Math.max(0, this.camCutFlashTimer - 0.016);
      }

      const focusScreenRatio = (engine.mode === 'jockey' && !engine.isReplay) ? 0.38 : 0.52;
      const targetCamX = Math.max(-14, focusRunner.x - (W * focusScreenRatio) / PIXELS_PER_METER);
      if (engine.phase === 'countdown') {
        this.cameraX = -10;
        this.sideCamYOffset = 0;
      } else if (this._snapCamera || !Number.isFinite(this.cameraX)) {
        this.cameraX = targetCamX;
        this.sideCamYOffset = -this._sideBendOffsetY(focusRunner.x, race, camState, H) * 0.62;
        this._snapCamera = false;
      } else {
        this.cameraX += (targetCamX - this.cameraX) * 0.14;
        const targetYOff = -this._sideBendOffsetY(focusRunner.x, race, camState, H) * 0.62;
        this.sideCamYOffset += (targetYOff - this.sideCamYOffset) * 0.12;
      }

      // 跑道基準垂直區域幾何
      const skyBottom = Math.round(H * 0.35);
      const trackTop = skyBottom + 18;
      const trackBottom = H - 26;
      const trackH = trackBottom - trackTop;

      // 1. 天空與香港地平線背景 (對面直路看遠山高樓，最後直路看經典看台與大螢幕！)
      this._drawBackground(ctx, W, H, skyBottom, venue, engine, camState);

      // 2. 真實彎曲跑道地面 + 內場草坪/外圍分色 + 彎曲剪草紋與 7 條虛線走線
      this._drawTrackSurface(ctx, W, H, trackTop, trackBottom, venue, race, camState);

      // 3. 彎道跟隨距離柱、起點閘廂與終點線
      this._drawTrackMarkers(ctx, W, H, trackTop, trackBottom, race, engine, camState);

      // 4. 上緣護欄 (最後直路 = 白色內欄；對面直路 = 深藍金邊外欄)
      this._drawCurvedRail(ctx, W, H, trackTop, true, camState.innerAtTop, race, camState, venue);

      // 5. 粒子 (草碎/泥塵/衝刺金光)
      this._drawParticles(ctx, W, H, trackTop, trackH, engine.particles, race, camState);

      // 6. 依畫面由上至下深度排序繪製馬匹，營造真實 2.5D 遮擋立體感 (兼容雙向直路!)
      const drawOrder = [...engine.runners].sort((a, b) =>
        camState.innerAtTop ? (a.lane - b.lane) : (b.lane - a.lane)
      );
      for (const r of drawOrder) {
        this._drawHorseAndJockey(ctx, W, H, r, trackTop, trackH, venue.isNight, engine, race, camState);
      }

      // 7. 下緣護欄 (最後直路 = 深藍金邊外欄；對面直路 = 白色內欄)
      this._drawCurvedRail(ctx, W, H, trackBottom, false, !camState.innerAtTop, race, camState, venue);

      // 8. 機位切換柔焦過渡 + 鏡頭與內外欄識別標籤
      this._drawSideCameraBadge(ctx, W, H, camState, engine);

      // 9. 右上角真實馬場環形跑道小地圖
      this._drawMiniMap(ctx, W, engine);

      // 9b. 橫向騎師視角最後 200 米「車輪鞭」解鎖熱血橫幅
      if (!engine.isReplay && engine.mode === 'jockey' && typeof engine.getPlayerRunner === 'function') {
        const pl = engine.getPlayerRunner();
        const plRem = pl ? (race.distance - pl.x) : 999;
        if (pl && !pl.finished && plRem <= 200 && plRem > 0 && engine.phase !== 'countdown' && engine.phase !== 'gate_window') {
          const pulse = 0.5 + 0.5 * Math.sin(engine.elapsedReal * 16);
          const bw = W < 520 ? 236 : 300;
          ctx.save();
          ctx.fillStyle = `rgba(217, 119, 6, ${0.84 + pulse * 0.14})`;
          this._roundRect(ctx, W * 0.5 - bw * 0.5, 14, bw, 30, 15);
          ctx.fill();
          ctx.strokeStyle = '#fef08a';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.font = `bold ${W < 520 ? 11.5 : 13}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText(
            W < 520 ? '🔥 最後200m 車輪鞭！狂按打鞭！' : '🔥 最後200米 車輪鞭解鎖！狂按 [Space] 必完美！',
            W * 0.5,
            34
          );
          ctx.restore();
        }
      }

      // 10. 終點影相慢動作濾鏡與紅線特效
      if (engine.phase === 'photo_slowmo') {
        this._drawPhotoFinishEffect(ctx, W, H);
      }

      // 11. 開閘倒數大字覆蓋層
      if (engine.phase === 'countdown') {
        this._drawCountdownOverlay(ctx, W, H, engine);
      }
      // 12. 重播電視台浮水印 (橫向第三人稱重播模式)
      if (engine.isReplay) {
        this._drawReplayWatermark(ctx, W, '📺 電視橫向第三人稱重播', engine);
      }
    }

    // ============================================================
    // 第三人稱背後追隨 3D 鏡頭 (Third-Person Chase Cam - 賽後重播專用)
    // 鏡頭懸浮於焦點馬匹後方約 6.8 米、高 3.0 米處，完整俯瞰馬匹與對手走位！
    // ============================================================
    _renderThirdPersonChase(engine) {
      const ctx = this.ctx;
      const W = this.width;
      const H = this.height;
      const race = engine.race;
      const venue = race.venue;

      let focus = null;
      if (engine.cameraTargetNum) {
        focus = engine.runners.find(r => r.horse.number === engine.cameraTargetNum);
      }
      if (!focus) focus = engine.getLeader();
      if (!focus) return;

      const dist = race.distance;
      const rem = dist - focus.x;
      const inBend = this._isPointInBend(venue, dist, rem);

      const targetCurve = inBend ? (0.42 + venue.turnTightness * 0.58) : 0;
      this.fpvCurve += (targetCurve - this.fpvCurve) * 0.08;

      // 攝影機位於焦點馬匹後方 6.8 米，跑道線平滑追隨焦點馬
      const camZ = focus.x - 6.8;
      const camLane = focus.lane * 0.72 + (HKRaceEngine.NUM_LANES * 0.5 - 0.5) * 0.28;
      const horizonY = H * 0.34;
      const vpX = W * 0.5 + this.fpvCurve * 65;
      const focal = W * 0.66;
      const camHeight = 3.15; // 第三人稱高視角，視野更開闊！
      const laneSpacingWorld = 1.95;

      // 3D 投影 (香港右轉賽道：右邊=+X 為內欄 lane=0，左邊=-X 為外疊 lane=6)
      const project = (worldLane, dz) => {
        const zEff = Math.max(0.4, dz);
        const scale = focal / (zEff + 2.4);
        const bendShift = this.fpvCurve * (zEff * zEff) * 0.010;
        const x = vpX + (camLane - worldLane) * laneSpacingWorld * scale + bendShift;
        const y = horizonY + camHeight * scale;
        return { x, y, scale };
      };

      // 1. 遠景天空與香港地平線
      this._drawFpvSkyAndHorizon(ctx, W, H, horizonY, venue, engine);

      // 2. 透視賽道地面切片 (左=外欄 outer, 右=內欄 inner)
      const leftEdgeLane = HKRaceEngine.NUM_LANES - 0.45;
      const rightEdgeLane = -0.55;
      const isDirt = venue.surface === 'dirt';

      ctx.fillStyle = isDirt ? '#9a6b3b' : (venue.isNight ? '#0e4224' : '#165a31');
      ctx.fillRect(0, horizonY - 2, W, H - horizonY + 10);

      const zSlices = [];
      for (let i = 0; i <= 42; i++) {
        const t = i / 42;
        zSlices.push(0.6 + Math.pow(t, 2.35) * 150);
      }

      for (let i = zSlices.length - 1; i > 0; i--) {
        const dzFar = zSlices[i];
        const dzNear = zSlices[i - 1];
        const worldZMid = camZ + (dzFar + dzNear) * 0.5;

        const pFarL = project(leftEdgeLane, dzFar);
        const pFarR = project(rightEdgeLane, dzFar);
        const pNearL = project(leftEdgeLane, dzNear);
        const pNearR = project(rightEdgeLane, dzNear);

        ctx.fillStyle = venue.isNight ? '#0a291a' : '#154d2b';
        ctx.fillRect(0, pFarL.y, W, Math.max(1, pNearL.y - pFarL.y + 1));

        const stripeAlt = Math.floor(worldZMid / 7) % 2 === 0;
        if (isDirt) {
          ctx.fillStyle = stripeAlt ? '#b98752' : '#c6955f';
        } else if (venue.isNight) {
          ctx.fillStyle = stripeAlt ? '#156236' : '#1b7742';
        } else {
          ctx.fillStyle = stripeAlt ? '#218248' : '#2a9856';
        }

        ctx.beginPath();
        ctx.moveTo(pFarL.x, pFarL.y);
        ctx.lineTo(pFarR.x, pFarR.y);
        ctx.lineTo(pNearR.x, pNearR.y + 1);
        ctx.lineTo(pNearL.x, pNearL.y + 1);
        ctx.closePath();
        ctx.fill();

        // 終點格仔地線
        if (camZ + dzNear <= dist && camZ + dzFar >= dist - 2.2) {
          const cols = 14;
          for (let c = 0; c < cols; c++) {
            const u0 = c / cols;
            const u1 = (c + 1) / cols;
            ctx.fillStyle = c % 2 === 0 ? '#ffffff' : '#dc2626';
            ctx.beginPath();
            ctx.moveTo(pFarL.x + (pFarR.x - pFarL.x) * u0, pFarL.y);
            ctx.lineTo(pFarL.x + (pFarR.x - pFarL.x) * u1, pFarR.y);
            ctx.lineTo(pNearL.x + (pNearR.x - pNearL.x) * u1, pNearR.y);
            ctx.lineTo(pNearL.x + (pNearR.x - pNearL.x) * u0, pNearL.y);
            ctx.closePath();
            ctx.fill();
          }
        }
      }

      // 3. 跑道虛線、左右 3D 護欄、距離柱及終點拱門
      ctx.strokeStyle = isDirt ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.14)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([8, 12]);
      for (let l = 0.5; l < HKRaceEngine.NUM_LANES - 0.5; l += 1) {
        ctx.beginPath();
        for (let i = 0; i < zSlices.length; i += 2) {
          const pt = project(l, zSlices[i]);
          if (i === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);

      this._drawFpvRails(ctx, project, camZ, leftEdgeLane, rightEdgeLane, venue.isNight);
      this._drawFpvMarkersAndFinish(ctx, project, camZ, dist, leftEdgeLane, rightEdgeLane);

      // 4. 繪製所有鏡頭前方馬匹 (包含焦點馬匹本人！依遠至近排序)
      const visibleRunners = engine.runners
        .filter(r => r.x - camZ > 1.2 && r.x - camZ < 145)
        .sort((a, b) => (b.x - camZ) - (a.x - camZ));

      for (const r of visibleRunners) {
        const dz = r.x - camZ;
        const proj = project(r.lane, dz);
        const isFocus = r === focus;

        // 焦點馬腳下顯示高亮追隨光環
        if (isFocus) {
          const ringS = proj.scale * 0.055;
          ctx.save();
          ctx.strokeStyle = r.isPlayer ? '#38bdf8' : '#fbbf24';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.ellipse(proj.x, proj.y, 19 * ringS, 6 * ringS, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        // 重用 3D 背影馬匹繪製，並加上焦點高亮名牌
        this._drawFpvRivalHorse(ctx, r, proj, dz, { lane: -99 }, venue.isNight);

        // 若該馬正在打鞭，於第三人稱視角繪出揮鞭殘影
        if (r.whipAnimTimer > 0) {
          const s = proj.scale * 0.048;
          ctx.save();
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = Math.max(1.5, 2.5 * s);
          ctx.beginPath();
          ctx.moveTo(proj.x + 8 * s, proj.y - 42 * s);
          ctx.lineTo(proj.x + 22 * s, proj.y - 54 * s);
          ctx.stroke();
          ctx.restore();
        }
      }

      // 5. 小地圖與重播浮水印
      this._drawMiniMap(ctx, W, engine);
      this._drawReplayWatermark(
        ctx,
        W,
        `🐎 第三人稱背後追隨鏡頭｜焦點：${focus.horse.number}號「${focus.horse.name}」`,
        engine
      );
    }

    _drawReplayWatermark(ctx, W, subtitle, engine) {
      const isNarrow = W < 520;
      const bw = isNarrow ? 172 : 310;
      const bh = isNarrow ? 36 : 44;
      ctx.save();
      ctx.fillStyle = 'rgba(10, 18, 28, 0.82)';
      this._roundRect(ctx, 10, 10, bw, bh, 8);
      ctx.fill();
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.7)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // 閃爍紅點
      const blink = Math.floor(performance.now() / 450) % 2 === 0;
      ctx.fillStyle = blink ? '#ef4444' : '#991b1b';
      ctx.beginPath();
      ctx.arc(22, isNarrow ? 22 : 24, 4.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#fbbf24';
      ctx.font = `bold ${isNarrow ? 10 : 11.5}px sans-serif`;
      ctx.textAlign = 'left';
      ctx.fillText(`REPLAY ${engine.replaySpeedLabel || '1x'}`, 33, isNarrow ? 25 : 28);

      ctx.fillStyle = '#e2e8f0';
      ctx.font = `${isNarrow ? 9 : 10.5}px sans-serif`;
      const shortSub = isNarrow ? subtitle.slice(0, 18) : subtitle;
      ctx.fillText(shortSub, 18, isNarrow ? 39 : 45);
      ctx.restore();
    }

    // ============================================================
    // 騎師第一人稱 3D 透視視角渲染 (First-Person Jockey View)
    // ============================================================
    _renderFirstPerson(engine) {
      const ctx = this.ctx;
      const W = this.width;
      const H = this.height;
      const race = engine.race;
      const venue = race.venue;
      const player = engine.getPlayerRunner();
      if (!player) return;

      const dist = race.distance;
      const rem = dist - player.x;
      const inBend = this._isPointInBend(venue, dist, rem);

      // 平滑轉彎曲率與車身/騎姿傾斜感
      const targetCurve = inBend ? (0.45 + venue.turnTightness * 0.65) : 0;
      this.fpvCurve += (targetCurve - this.fpvCurve) * 0.05;

      // 右轉賽道：向內欄(up) = 向右微傾(+0.045)，向外疊(down) = 向左微傾(-0.045)
      const targetRoll = engine.input.up ? 0.045 : engine.input.down ? -0.045 : 0;
      this.fpvRoll += (targetRoll - this.fpvRoll) * 0.14;

      // 開閘門展開動畫進度 (0=緊閉, 1=全開)
      if (engine.phase === 'countdown') {
        this.fpvGateOpenAnim = 0;
      } else {
        this.fpvGateOpenAnim = Math.min(1, this.fpvGateOpenAnim + 0.11);
      }

      const phase = player.stridePhase;
      const isVeh = player.vehicle === 'moto' || player.vehicle === 'f1';
      const speedRatio = Math.min(1.3, player.speed / 17.0);
      const bobY = isVeh
        ? Math.sin(engine.elapsedReal * 38) * (player.speed > 1 ? 1.4 : 0.4)
        : Math.sin(phase * 2) * (player.speed > 1 ? 6.5 * speedRatio : 0.8);
      const bobX = isVeh
        ? Math.cos(engine.elapsedReal * 24) * (player.speed > 1 ? 0.9 : 0)
        : Math.cos(phase) * (player.speed > 1 ? 2.5 * speedRatio : 0);

      const horizonY = H * 0.37 + bobY * 0.55;
      const vpX = W * 0.5 + bobX + this.fpvCurve * (W < 520 ? 35 : 65);
      const focal = W < 520 ? W * 0.78 : W * 0.64;
      const camHeight = W < 520 ? 1.85 : 2.05;
      const laneSpacingWorld = W < 520 ? 1.55 : 1.95; // 手機窄屏微調跑道視角寬度，更易同時看清內外欄！
      const camLane = player.lane;
      const camZ = player.x;

      // 3D 投影公式：將 (世界跑道線, 前方距離dz) 轉為螢幕座標 (香港右轉賽道：右=內欄 lane=0，左=外欄 lane=6)
      const project = (worldLane, dz) => {
        const zEff = Math.max(0.35, dz);
        const scale = focal / (zEff + 2.3);
        const bendShift = this.fpvCurve * (zEff * zEff) * 0.011;
        const x = vpX + (camLane - worldLane) * laneSpacingWorld * scale + bendShift;
        const y = horizonY + camHeight * scale;
        return { x, y, scale };
      };

      ctx.save();
      // 轉線時微幅視覺傾斜 (增加策騎臨場感)
      ctx.translate(W * 0.5, H * 0.5);
      ctx.rotate(this.fpvRoll);
      ctx.translate(-W * 0.5, -H * 0.5);

      // 1. 遠景天空、香港高樓/山巒、看台
      this._drawFpvSkyAndHorizon(ctx, W, H, horizonY, venue, engine);

      // 2. 透視賽道地面切片 (左=外欄 outer, 右=內欄 inner，剪草紋/泥地紋高速迎面掠過)
      const leftEdgeLane = HKRaceEngine.NUM_LANES - 0.45;
      const rightEdgeLane = -0.55;
      const isDirt = venue.surface === 'dirt';

      // 先鋪底草/泥色
      ctx.fillStyle = isDirt ? '#9a6b3b' : (venue.isNight ? '#0e4224' : '#165a31');
      ctx.fillRect(-40, horizonY - 2, W + 80, H - horizonY + 50);

      // 生成非線性 Z 深度切層 (近密遠疏)
      const zSlices = [];
      for (let i = 0; i <= 42; i++) {
        const t = i / 42;
        zSlices.push(0.45 + Math.pow(t, 2.35) * 145);
      }

      for (let i = zSlices.length - 1; i > 0; i--) {
        const dzFar = zSlices[i];
        const dzNear = zSlices[i - 1];
        const worldZMid = camZ + (dzFar + dzNear) * 0.5;

        const pFarL = project(leftEdgeLane, dzFar);
        const pFarR = project(rightEdgeLane, dzFar);
        const pNearL = project(leftEdgeLane, dzNear);
        const pNearR = project(rightEdgeLane, dzNear);

        // 場外草坡/看台基座
        ctx.fillStyle = venue.isNight ? '#0a291a' : '#154d2b';
        ctx.fillRect(-40, pFarL.y, W + 80, Math.max(1, pNearL.y - pFarL.y + 1));

        // 賽道剪草紋條帶 (每 7 米交替深淺)
        const stripeAlt = Math.floor(worldZMid / 7) % 2 === 0;
        if (isDirt) {
          ctx.fillStyle = stripeAlt ? '#b98752' : '#c6955f';
        } else if (venue.isNight) {
          ctx.fillStyle = stripeAlt ? '#156236' : '#1b7742';
        } else {
          ctx.fillStyle = stripeAlt ? '#218248' : '#2a9856';
        }

        ctx.beginPath();
        ctx.moveTo(pFarL.x, pFarL.y);
        ctx.lineTo(pFarR.x, pFarR.y);
        ctx.lineTo(pNearR.x, pNearR.y + 1);
        ctx.lineTo(pNearL.x, pNearL.y + 1);
        ctx.closePath();
        ctx.fill();

        // 終點紅白格仔地線
        if (camZ + dzNear <= dist && camZ + dzFar >= dist - 2.2) {
          const cols = 14;
          for (let c = 0; c < cols; c++) {
            const u0 = c / cols;
            const u1 = (c + 1) / cols;
            const flx = pFarL.x + (pFarR.x - pFarL.x) * u0;
            const frx = pFarL.x + (pFarR.x - pFarL.x) * u1;
            const nlx = pNearL.x + (pNearR.x - pNearL.x) * u0;
            const nrx = pNearL.x + (pNearR.x - pNearL.x) * u1;
            ctx.fillStyle = c % 2 === 0 ? '#ffffff' : '#dc2626';
            ctx.beginPath();
            ctx.moveTo(flx, pFarL.y);
            ctx.lineTo(frx, pFarR.y);
            ctx.lineTo(nrx, pNearR.y);
            ctx.lineTo(nlx, pNearL.y);
            ctx.closePath();
            ctx.fill();
          }
        }
      }

      // 3. 透視跑道虛線 (輔助判斷 7 條走線)
      ctx.strokeStyle = isDirt ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.14)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([8, 12]);
      for (let l = 0.5; l < HKRaceEngine.NUM_LANES - 0.5; l += 1) {
        ctx.beginPath();
        for (let i = 0; i < zSlices.length; i += 2) {
          const pt = project(l, zSlices[i]);
          if (i === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // 4. 左右兩側 3D 護欄 (左=外疊外欄, 右=純白內欄慳位)
      this._drawFpvRails(ctx, project, camZ, leftEdgeLane, rightEdgeLane, venue.isNight);

      // 5. 距離柱 (200m/400m/600m...) 與 終點拱門凱旋柱
      this._drawFpvMarkersAndFinish(ctx, project, camZ, dist, leftEdgeLane, rightEdgeLane);

      // 6. 依遠至近繪製前方對手馬匹 (3D 背影/斜後方奔馳視角)
      const aheadRunners = engine.runners
        .filter(r => !r.isPlayer && r.x - camZ > 0.7 && r.x - camZ < 140)
        .sort((a, b) => (b.x - camZ) - (a.x - camZ));

      for (const r of aheadRunners) {
        this._drawFpvRivalHorse(ctx, r, project(r.lane, r.x - camZ), r.x - camZ, player, venue.isNight);
      }

      // 7. 飛濺草碎/泥塵粒子
      for (const pt of engine.particles) {
        const dz = pt.x - camZ;
        if (dz < 0.6 || dz > 55) continue;
        const proj = project(pt.lane, dz);
        const rSize = Math.max(1.2, pt.size * proj.scale * 0.032);
        ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife) * 0.85;
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(proj.x, proj.y - rSize * 1.8, rSize, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // 8. 起步閘廂金屬門 (倒數時橫亙眼前，開閘瞬間左右彈開！)
      const gateDz = 1.6 - camZ;
      if (gateDz > -2 && camZ < 6) {
        this._drawFpvStartingGate(ctx, W, H, this.fpvGateOpenAnim);
      }

      // 9. 前景：自己座騎嘅馬頸、馬頭、雙耳、鬃毛、韁繩、騎師雙手與揮鞭動畫！
      this._drawFpvOwnHorseAndHands(ctx, W, H, player, engine, bobX, bobY);

      ctx.restore();

      // 10. 速度線、遮擋氣流、塞車警告、側翼對手提示、小地圖、視角標章
      this._drawFpvHudOverlays(ctx, W, H, player, engine);
      this._drawMiniMap(ctx, W, engine);

      if (engine.phase === 'photo_slowmo') {
        this._drawPhotoFinishEffect(ctx, W, H);
      }
      if (engine.phase === 'countdown') {
        this._drawCountdownOverlay(ctx, W, H, engine);
      }
    }

    _drawFpvSkyAndHorizon(ctx, W, H, horizonY, venue, engine) {
      const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY);
      if (venue.isNight) {
        skyGrad.addColorStop(0, '#050916');
        skyGrad.addColorStop(0.6, '#0f1c38');
        skyGrad.addColorStop(1, '#1f3154');
      } else if (venue.surface === 'dirt') {
        skyGrad.addColorStop(0, '#1e5082');
        skyGrad.addColorStop(0.65, '#6ca3ca');
        skyGrad.addColorStop(1, '#dfd0b0');
      } else {
        skyGrad.addColorStop(0, '#134e84');
        skyGrad.addColorStop(0.6, '#4c99d4');
        skyGrad.addColorStop(1, '#b6dcf5');
      }
      ctx.fillStyle = skyGrad;
      ctx.fillRect(-40, -30, W + 80, horizonY + 35);

      const shiftX = -this.fpvCurve * 90;

      if (venue.isNight) {
        // 繁星
        for (const s of this.stars) {
          const alpha = 0.4 + 0.5 * Math.sin(engine.elapsedReal * 2 + s.twinkle);
          ctx.fillStyle = `rgba(255,255,240,${alpha.toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(s.x * W, s.y * horizonY * 1.9, s.r, 0, Math.PI * 2);
          ctx.fill();
        }
        // 跑馬地摩天大廈天際線環繞賽道上方
        for (const b of this.skylineBuildings.list) {
          const bx = ((b.x + shiftX) % (W + 160) + (W + 160)) % (W + 160) - 80;
          const bh = b.h * 0.72;
          const by = horizonY - bh;
          ctx.fillStyle = '#0c1528';
          ctx.fillRect(bx, by, b.w * 0.85, bh + 4);
          for (const win of b.windows) {
            if (win.wy * 0.72 < bh - 8) {
              ctx.fillStyle = win.warm ? 'rgba(251, 191, 36, 0.7)' : 'rgba(125, 211, 252, 0.55)';
              ctx.fillRect(bx + win.wx * 0.8, by + win.wy * 0.72, 3, 4);
            }
          }
        }
        // 夜賽巨型射燈光暈
        [W * 0.18, W * 0.82].forEach(lx => {
          const glow = ctx.createRadialGradient(lx, horizonY - 58, 4, lx, horizonY - 20, 120);
          glow.addColorStop(0, 'rgba(254, 249, 195, 0.55)');
          glow.addColorStop(1, 'rgba(254, 249, 195, 0)');
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(lx, horizonY - 50, 120, 0, Math.PI * 2);
          ctx.fill();
        });
      } else {
        // 沙田遠山輪廓 (獅子山/八仙嶺)
        ctx.fillStyle = venue.surface === 'dirt' ? '#586d63' : '#3a6f59';
        ctx.beginPath();
        ctx.moveTo(-40, horizonY + 5);
        for (let x = -40; x <= W + 60; x += 35) {
          const ridge = Math.sin((x - shiftX) * 0.008) * 28 + Math.cos((x - shiftX) * 0.02) * 14 + 34;
          ctx.lineTo(x, horizonY - ridge);
        }
        ctx.lineTo(W + 60, horizonY + 5);
        ctx.closePath();
        ctx.fill();

        // 遠處沙田馬場綠頂大看台剪影 (位於外欄左側，貼合香港右轉直路實景)
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(-W * 0.04 + shiftX * 0.5, horizonY - 26, W * 0.42, 26);
        ctx.fillStyle = '#0c4a38';
        ctx.fillRect(-W * 0.06 + shiftX * 0.5, horizonY - 33, W * 0.46, 8);
      }
    }

    _drawFpvRails(ctx, project, camZ, leftLane, rightLane, isNight) {
      const postSpacing = 6; // 每 6 米一支護欄柱
      const firstPostZ = Math.ceil(camZ / postSpacing) * postSpacing;

      // sideIdx === 0: leftLane (外欄，銀灰配金邊防撞欄); sideIdx === 1: rightLane (內欄，純白賽馬會跑道內欄)
      [leftLane, rightLane].forEach((edgeLane, sideIdx) => {
        const isInnerRail = sideIdx === 1;
        const railColor = isInnerRail
          ? (isNight ? '#f8fafc' : '#ffffff')
          : (isNight ? '#94a3b8' : '#cbd5e1');
        const postColor = isInnerRail
          ? (isNight ? '#e2e8f0' : '#ffffff')
          : '#64748b';

        // 護欄頂部橫桿
        ctx.strokeStyle = railColor;
        ctx.lineWidth = isInnerRail ? 3.8 : 2.8;
        ctx.beginPath();
        for (let dz = 1.0; dz <= 125; dz += (dz < 18 ? 1.5 : 6)) {
          const p = project(edgeLane, dz);
          const railH = p.scale * (isInnerRail ? 0.94 : 0.88);
          if (dz === 1.0) ctx.moveTo(p.x, p.y - railH);
          else ctx.lineTo(p.x, p.y - railH);
        }
        ctx.stroke();

        // 外欄頂部加上淡金色外圍欄標示線，令玩家一眼分清左外欄 / 右內欄！
        if (!isInnerRail) {
          ctx.strokeStyle = 'rgba(212, 175, 55, 0.72)';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          for (let dz = 1.0; dz <= 115; dz += (dz < 18 ? 2 : 7)) {
            const p = project(edgeLane, dz);
            const railH = p.scale * 0.62;
            if (dz === 1.0) ctx.moveTo(p.x, p.y - railH);
            else ctx.lineTo(p.x, p.y - railH);
          }
          ctx.stroke();
        }

        // 護欄支柱 (由遠至近)
        for (let z = firstPostZ + 114; z >= firstPostZ; z -= postSpacing) {
          const dz = z - camZ;
          if (dz < 0.8 || dz > 120) continue;
          const p = project(edgeLane, dz);
          const postH = p.scale * (isInnerRail ? 0.96 : 0.90);
          const postW = Math.max(1.5, p.scale * (isInnerRail ? 0.095 : 0.075));
          ctx.fillStyle = postColor;
          ctx.fillRect(p.x - postW * 0.5, p.y - postH, postW, postH);
        }
      });
    }

    _drawFpvMarkersAndFinish(ctx, project, camZ, dist, leftLane, rightLane) {
      // 距離柱 (每 200 米，豎立在右側內欄草坪內場側，貼合香港右轉馬場！)
      for (let m = 200; m < dist; m += 200) {
        const dz = m - camZ;
        if (dz < 1.2 || dz > 130) continue;
        const p = project(rightLane - 0.35, dz);
        const poleH = p.scale * 2.1;
        const boardW = p.scale * 1.1;
        const boardH = p.scale * 0.52;
        const rem = dist - m;

        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(p.x - Math.max(1, p.scale * 0.06), p.y - poleH, Math.max(2, p.scale * 0.12), poleH);
        ctx.fillStyle = rem <= 400 ? '#dc2626' : '#0f5132';
        ctx.fillRect(p.x - boardW * 0.5, p.y - poleH - boardH * 0.3, boardW, boardH);
        if (dz < 55) {
          ctx.fillStyle = '#ffffff';
          ctx.font = `bold ${Math.max(8, Math.round(p.scale * 0.28))}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText(`${rem}m`, p.x, p.y - poleH + boardH * 0.35);
        }
      }

      // 終點凱旋門與紅金大柱 (leftLane 在左外側、rightLane 在右內側，確保 pL.x < pR.x)
      const fDz = dist - camZ;
      if (fDz > 0.7 && fDz < 145) {
        const pL = project(leftLane + 0.25, fDz);
        const pR = project(rightLane - 0.25, fDz);
        const archH = pL.scale * 3.8;
        const pillarW = Math.max(3, pL.scale * 0.26);

        // 左右終點大柱
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(pL.x - pillarW * 0.5, pL.y - archH, pillarW, archH);
        ctx.fillRect(pR.x - pillarW * 0.5, pR.y - archH, pillarW, archH);

        // 頂部金色橫額
        const bannerH = Math.max(6, pL.scale * 0.65);
        ctx.fillStyle = '#0a4f3c';
        ctx.fillRect(pL.x, pL.y - archH, pR.x - pL.x, bannerH);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = Math.max(1.2, pL.scale * 0.06);
        ctx.strokeRect(pL.x, pL.y - archH, pR.x - pL.x, bannerH);

        if (fDz < 85) {
          ctx.fillStyle = '#fbbf24';
          ctx.font = `bold ${Math.max(9, Math.round(pL.scale * 0.36))}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText('🏆 終點 FINISH 🏆', (pL.x + pR.x) * 0.5, pL.y - archH + bannerH * 0.72);
        }
      }
      ctx.textAlign = 'left';
    }

    // 繪製前方對手馬匹 (3D 後方/斜後方奔馳視角；若為搞怪電單車/F1跑車自動繪製專屬 3D 車尾！)
    _drawFpvRivalHorse(ctx, runner, proj, dz, player, isNight) {
      if (runner.vehicle === 'moto' || runner.vehicle === 'f1') {
        this._drawFpvRivalVehicle(ctx, runner, proj, dz, player, isNight);
        return;
      }
      const s = proj.scale * 0.048; // 基準縮放因子
      if (s < 0.1) return;

      const phase = runner.stridePhase;
      const gallopBob = Math.sin(phase * 2) * 3.2 * s;
      const coat = runner.horse.coat;
      const silk = runner.horse.silk;

      ctx.save();
      ctx.translate(proj.x, proj.y);

      // 地面陰影
      ctx.fillStyle = isNight ? 'rgba(0,0,0,0.48)' : 'rgba(0,0,0,0.28)';
      ctx.beginPath();
      ctx.ellipse(0, 0, 14 * s, 4.5 * s, 0, 0, Math.PI * 2);
      ctx.fill();

      // 雙後腿奔跑擺動
      const leftKick = Math.sin(phase) * 8 * s;
      const rightKick = Math.sin(phase + Math.PI * 0.85) * 8 * s;

      const drawRearLeg = (ox, kick) => {
        ctx.strokeStyle = coat.mane;
        ctx.lineWidth = Math.max(1.5, 4.2 * s);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(ox, -20 * s + gallopBob);
        ctx.lineTo(ox * 1.05, -10 * s + kick * 0.5);
        ctx.lineTo(ox * 0.95, -1 * s - Math.max(0, kick));
        ctx.stroke();
      };
      drawRearLeg(-6.5 * s, leftKick);
      drawRearLeg(6.5 * s, rightKick);

      // 馬臀部與軀幹 (微透視拉長)
      ctx.fillStyle = coat.body;
      ctx.beginPath();
      ctx.ellipse(0, -25 * s + gallopBob, 12.5 * s, 11 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = coat.highlight;
      ctx.beginPath();
      ctx.ellipse(-2 * s, -29 * s + gallopBob, 7.5 * s, 4.5 * s, 0, 0, Math.PI * 2);
      ctx.fill();

      // 飄動馬尾
      const tailSway = Math.sin(phase * 2) * 4 * s;
      ctx.strokeStyle = coat.mane;
      ctx.lineWidth = Math.max(1.5, 4.5 * s);
      ctx.beginPath();
      ctx.moveTo(0, -27 * s + gallopBob);
      ctx.quadraticCurveTo(tailSway, -17 * s, tailSway * 1.3, -10 * s);
      ctx.stroke();

      // 前方露出的馬耳輪廓
      ctx.fillStyle = coat.body;
      ctx.beginPath();
      ctx.moveTo(-5 * s, -38 * s + gallopBob);
      ctx.lineTo(-3 * s, -45 * s + gallopBob);
      ctx.lineTo(-1 * s, -38 * s + gallopBob);
      ctx.moveTo(1 * s, -38 * s + gallopBob);
      ctx.lineTo(3 * s, -45 * s + gallopBob);
      ctx.lineTo(5 * s, -38 * s + gallopBob);
      ctx.fill();

      // 鞍布號碼牌 (背側可見白底)
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-11 * s, -31 * s + gallopBob, 22 * s, 6 * s);

      // 騎師背影 (蹲伏於馬背上，穿著專屬綵衣！)
      // 馬褲
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.ellipse(0, -34 * s + gallopBob, 8 * s, 5 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      // 綵衣背部
      ctx.fillStyle = silk.primary;
      ctx.beginPath();
      ctx.ellipse(0, -43 * s + gallopBob, 9.5 * s, 8 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      // 綵衣副色斜帶/條紋
      ctx.strokeStyle = silk.secondary;
      ctx.lineWidth = Math.max(1.2, 3 * s);
      ctx.beginPath();
      ctx.moveTo(-6 * s, -38 * s + gallopBob);
      ctx.lineTo(6 * s, -48 * s + gallopBob);
      ctx.stroke();
      // 頭盔
      ctx.fillStyle = silk.cap;
      ctx.beginPath();
      ctx.arc(0, -53 * s + gallopBob, 5.2 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = Math.max(0.8, 1.2 * s);
      ctx.stroke();

      // 近距離對手編號名牌 (聯機玩家以青綠高光標示；正阻擋於玩家前方顯示紅色警示框)
      if (dz < 52 || runner.humanPlayerName) {
        const isBlocking = dz < 4.5 && Math.abs(runner.lane - player.lane) < 0.6;
        const isRemoteHuman = Boolean(runner.humanPlayerName && !runner.isPlayer);
        const labelY = -64 * s + gallopBob;
        const fontSize = Math.max(9, Math.min(13, Math.round(9 + Math.max(0, 44 - dz) * 0.1)));
        ctx.font = `bold ${fontSize}px sans-serif`;
        const text = isRemoteHuman
          ? `👤 ${runner.humanPlayerName} (#${runner.horse.number})`
          : `${runner.horse.number}號 ${runner.horse.name}`;
        const tw = ctx.measureText(text).width + 12;

        ctx.fillStyle = isBlocking
          ? 'rgba(220, 38, 38, 0.92)'
          : isRemoteHuman ? 'rgba(6, 95, 70, 0.92)' : 'rgba(15, 23, 42, 0.78)';
        this._roundRect(ctx, -tw * 0.5, labelY - 12, tw, 17, 4);
        ctx.fill();
        if (isBlocking || isRemoteHuman) {
          ctx.strokeStyle = isBlocking ? '#fef08a' : '#34d399';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.fillText(text, 0, labelY);
      }

      ctx.restore();
    }

    // 3D 追隨／對手視角：繪製搞怪電單車或 F1 跑車車尾與排氣火焰！
    _drawFpvRivalVehicle(ctx, runner, proj, dz, player, isNight) {
      const s = proj.scale * 0.048;
      if (s < 0.1) return;
      const silk = runner.horse.silk;
      const isF1 = runner.vehicle === 'f1';
      const boosting = runner.whipBoostTimer > 0;
      const vib = Math.sin(runner.stridePhase * 3) * 0.8 * s;

      ctx.save();
      ctx.translate(proj.x, proj.y);

      // 地面陰影
      ctx.fillStyle = isNight ? 'rgba(0,0,0,0.55)' : 'rgba(0,0,0,0.34)';
      ctx.beginPath();
      ctx.ellipse(0, 0, (isF1 ? 24 : 13) * s, 5 * s, 0, 0, Math.PI * 2);
      ctx.fill();

      if (isF1) {
        // F1 寬闊光頭後輪 (左右雙巨胎)
        ctx.fillStyle = '#0f172a';
        this._roundRect(ctx, -23 * s, -17 * s + vib, 10 * s, 17 * s, 2.5 * s);
        ctx.fill();
        this._roundRect(ctx, 13 * s, -17 * s + vib, 10 * s, 17 * s, 2.5 * s);
        ctx.fill();
        // 輪胎紅線條紋
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = Math.max(1, 1.4 * s);
        ctx.strokeRect(-22 * s, -15 * s + vib, 8 * s, 13 * s);
        ctx.strokeRect(14 * s, -15 * s + vib, 8 * s, 13 * s);

        // 底部碳纖擴散器 + 閃爍 FIA 紅色雨燈
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(-14 * s, -11 * s + vib, 28 * s, 9 * s);
        const blink = Math.floor(performance.now() / 180) % 2 === 0;
        ctx.fillStyle = blink ? '#ff1e1e' : '#991b1b';
        ctx.fillRect(-2.2 * s, -9.5 * s + vib, 4.4 * s, 5 * s);

        // 車身引擎蓋與側箱 (使用馬匹綵衣主副色)
        ctx.fillStyle = silk.primary;
        ctx.beginPath();
        ctx.moveTo(-15 * s, -10 * s + vib);
        ctx.lineTo(-10 * s, -22 * s + vib);
        ctx.lineTo(10 * s, -22 * s + vib);
        ctx.lineTo(15 * s, -10 * s + vib);
        ctx.closePath();
        ctx.fill();
        // 進氣口與車手頭盔
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(0, -25 * s + vib, 5.2 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = silk.cap;
        ctx.beginPath();
        ctx.arc(0, -28 * s + vib, 4.4 * s, 0, Math.PI * 2);
        ctx.fill();

        // 標誌性高聳 F1 尾翼 (DRS 開啟時上揚！)
        const drsLift = boosting ? -3.5 * s : 0;
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(-16 * s, -30 * s + vib, 2.5 * s, 15 * s);
        ctx.fillRect(13.5 * s, -30 * s + vib, 2.5 * s, 15 * s);
        ctx.fillStyle = silk.primary;
        ctx.fillRect(-17 * s, -31 * s + vib + drsLift, 34 * s, 5.5 * s);
        ctx.fillStyle = silk.secondary;
        ctx.fillRect(-16 * s, -29.5 * s + vib + drsLift, 32 * s, 2 * s);

        // 噴射渦輪藍金火焰
        if (boosting) {
          ctx.fillStyle = '#38bdf8';
          ctx.beginPath();
          ctx.arc(0, -13 * s + vib, 5.5 * s, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#fef08a';
          ctx.beginPath();
          ctx.arc(0, -13 * s + vib, 3 * s, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        // 搞怪重機電單車 3D 車尾
        // 寬胎後輪
        ctx.fillStyle = '#0f172a';
        this._roundRect(ctx, -5.5 * s, -18 * s + vib, 11 * s, 18 * s, 4 * s);
        ctx.fill();
        // 雙排氣喉
        ctx.fillStyle = '#94a3b8';
        ctx.beginPath();
        ctx.arc(-8.5 * s, -15 * s + vib, 2.6 * s, 0, Math.PI * 2);
        ctx.arc(8.5 * s, -15 * s + vib, 2.6 * s, 0, Math.PI * 2);
        ctx.fill();
        if (boosting) {
          ctx.fillStyle = '#f97316';
          ctx.beginPath();
          ctx.arc(-8.5 * s, -15 * s + vib, 4.2 * s, 0, Math.PI * 2);
          ctx.arc(8.5 * s, -15 * s + vib, 4.2 * s, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#fef08a';
          ctx.beginPath();
          ctx.arc(-8.5 * s, -15 * s + vib, 2.1 * s, 0, Math.PI * 2);
          ctx.arc(8.5 * s, -15 * s + vib, 2.1 * s, 0, Math.PI * 2);
          ctx.fill();
        }
        // 銳利跑車尾殼 + LED 尾燈
        ctx.fillStyle = silk.primary;
        ctx.beginPath();
        ctx.moveTo(-10 * s, -24 * s + vib);
        ctx.lineTo(10 * s, -24 * s + vib);
        ctx.lineTo(6 * s, -16 * s + vib);
        ctx.lineTo(-6 * s, -16 * s + vib);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(-5 * s, -22 * s + vib, 10 * s, 2.5 * s);
        // 俯身重機車手背影與全罩頭盔
        ctx.fillStyle = '#1e293b';
        ctx.beginPath();
        ctx.ellipse(0, -34 * s + vib, 9.5 * s, 8.5 * s, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = silk.secondary;
        ctx.lineWidth = Math.max(1.2, 2.6 * s);
        ctx.beginPath();
        ctx.moveTo(-6 * s, -30 * s + vib);
        ctx.lineTo(6 * s, -38 * s + vib);
        ctx.stroke();
        ctx.fillStyle = silk.cap;
        ctx.beginPath();
        ctx.arc(0, -44 * s + vib, 5.6 * s, 0, Math.PI * 2);
        ctx.fill();
      }

      // 上方識別名牌
      if (dz < 75 || runner.humanPlayerName) {
        const icon = isF1 ? '🏎️' : '🏍️';
        const isRemoteHuman = Boolean(runner.humanPlayerName && !runner.isPlayer);
        const labelY = (isF1 ? -46 : -56) * s + vib;
        const fontSize = Math.max(9, Math.min(13, Math.round(9 + Math.max(0, 44 - dz) * 0.1)));
        ctx.font = `bold ${fontSize}px sans-serif`;
        const text = isRemoteHuman
          ? `${icon} ${runner.humanPlayerName} (#${runner.horse.number})`
          : `${icon} #${runner.horse.number} ${isF1 ? 'F1跑車' : '電單車'}`;
        const tw = ctx.measureText(text).width + 12;
        ctx.fillStyle = isF1 ? 'rgba(220, 38, 38, 0.92)' : 'rgba(217, 119, 6, 0.92)';
        this._roundRect(ctx, -tw * 0.5, labelY - 12, tw, 17, 4);
        ctx.fill();
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.fillText(text, 0, labelY);
      }

      ctx.restore();
    }

    _drawFpvStartingGate(ctx, W, H, openAnim) {
      const slide = openAnim * (W * 0.42);
      ctx.save();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 7;

      // 左閘門扇
      const leftW = W * 0.5 - slide;
      if (leftW > 0) {
        ctx.fillStyle = 'rgba(30, 41, 59, 0.45)';
        ctx.fillRect(0, H * 0.12, leftW, H * 0.88);
        ctx.strokeRect(4, H * 0.12, leftW - 6, H * 0.86);
        for (let y = H * 0.24; y < H * 0.9; y += 44) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(leftW, y);
          ctx.stroke();
        }
      }

      // 右閘門扇
      const rightX = W * 0.5 + slide;
      if (rightX < W) {
        ctx.fillStyle = 'rgba(30, 41, 59, 0.45)';
        ctx.fillRect(rightX, H * 0.12, W - rightX, H * 0.88);
        ctx.strokeRect(rightX + 2, H * 0.12, W - rightX - 6, H * 0.86);
        for (let y = H * 0.24; y < H * 0.9; y += 44) {
          ctx.beginPath();
          ctx.moveTo(rightX, y);
          ctx.lineTo(W, y);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 繪製第一人稱前景：自己座騎馬頸、雙耳、鬃毛、韁繩與騎師雙手/揮鞭 (若選用電單車/F1跑車自動切換成專屬 3D 駕駛艙！)
    _drawFpvOwnHorseAndHands(ctx, W, H, player, engine, bobX, bobY) {
      if (player.vehicle === 'moto' || player.vehicle === 'f1') {
        this._drawFpvVehicleCockpit(ctx, W, H, player, engine, bobX, bobY);
        return;
      }
      const coat = player.horse.coat;
      const silk = player.horse.silk;
      const phase = player.stridePhase;
      const isNarrow = W < 520;
      const fgScale = isNarrow ? 0.68 : 1.0;
      const cx = W * 0.5 + bobX * (isNarrow ? 0.9 : 1.4);
      const neckY = H + 12 + bobY * (isNarrow ? 1.1 : 1.8);
      const sprintPin = player.whipBoostTimer > 0 || engine.input.urge ? 0.32 : 0;

      ctx.save();
      ctx.translate(cx, neckY);
      ctx.scale(fgScale, fgScale);
      ctx.translate(-cx, -neckY);

      // 1. 馬頸主體 (從畫面底部正中延伸向前)
      const neckGrad = ctx.createLinearGradient(cx - 55, neckY - 120, cx + 55, neckY);
      neckGrad.addColorStop(0, coat.body);
      neckGrad.addColorStop(0.5, coat.highlight);
      neckGrad.addColorStop(1, coat.body);

      ctx.fillStyle = neckGrad;
      ctx.beginPath();
      ctx.moveTo(cx - 86, H + 35);
      ctx.quadraticCurveTo(cx - 52, neckY - 82, cx - 26, neckY - 126);
      ctx.quadraticCurveTo(cx, neckY - 140, cx + 26, neckY - 126);
      ctx.quadraticCurveTo(cx + 52, neckY - 82, cx + 86, H + 35);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.28)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // 2. 迎風飄動馬鬃
      const maneSway = Math.sin(phase * 2.5) * 6;
      ctx.strokeStyle = coat.mane;
      ctx.lineWidth = 9;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx, neckY - 128);
      ctx.quadraticCurveTo(cx + maneSway, neckY - 85, cx - maneSway * 0.6, H + 10);
      ctx.stroke();

      // 3. 警覺雙耳 (衝刺打鞭時微微向後壓低，超有馬感！)
      const drawEar = (side) => {
        ctx.save();
        ctx.translate(cx + side * 24, neckY - 126);
        ctx.rotate(side * (0.28 + sprintPin) + Math.sin(phase * 2) * 0.05);
        ctx.fillStyle = coat.body;
        ctx.beginPath();
        ctx.moveTo(-7, 4);
        ctx.quadraticCurveTo(-3, -24, 0, -32);
        ctx.quadraticCurveTo(6, -20, 7, 4);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = coat.mane;
        ctx.beginPath();
        ctx.moveTo(-3, 0);
        ctx.lineTo(0, -22);
        ctx.lineTo(3, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      };
      drawEar(-1);
      drawEar(1);

      // 4. 頭絡皮帶與韁繩 (左右各一條拉向騎師雙手)
      const leftHandX = cx - 108;
      const rightHandX = cx + 108;
      const handY = H - 26 + bobY * 0.9 + (engine.input.hold ? 14 : engine.input.urge ? -10 : 0);

      ctx.strokeStyle = '#1e1b18';
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(cx - 28, neckY - 114);
      ctx.quadraticCurveTo(cx - 68, neckY - 68, leftHandX, handY);
      ctx.moveTo(cx + 28, neckY - 114);
      ctx.quadraticCurveTo(cx + 68, neckY - 68, rightHandX, handY);
      ctx.stroke();

      // 5. 騎師綵衣袖口與手套
      const drawGloveHand = (hx, side) => {
        // 袖口 (穿著座騎專屬綵衣配色)
        ctx.fillStyle = silk.primary;
        ctx.beginPath();
        ctx.moveTo(hx - 24 * side, H + 30);
        ctx.lineTo(hx - 14 * side, handY - 6);
        ctx.lineTo(hx + 24 * side, handY + 12);
        ctx.lineTo(hx + 45 * side, H + 35);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = silk.secondary;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(hx - 10 * side, handY + 6);
        ctx.lineTo(hx + 22 * side, handY + 20);
        ctx.stroke();
        // 白色騎師手套
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.ellipse(hx, handY, 17, 13, side * 0.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      };
      drawGloveHand(leftHandX, -1);
      drawGloveHand(rightHandX, 1);

      // 6. 揮鞭第一人稱動畫 (右側甩出馬鞭與金光弧線)
      if (player.whipAnimTimer > 0) {
        const prog = 1 - player.whipAnimTimer / 0.35;
        const swingAngle = -0.9 + prog * 1.9;
        ctx.save();
        ctx.translate(rightHandX + 10, handY - 4);
        ctx.rotate(swingAngle);
        // 揮鞭金色殘影弧
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
        ctx.lineWidth = 8;
        ctx.beginPath();
        ctx.arc(0, 0, 95, -0.5, 0.15);
        ctx.stroke();
        // 馬鞭本體
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(20, -108);
        ctx.stroke();
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(16, -116, 8, 14);
        ctx.restore();
      }

      ctx.restore();
    }

    // 繪製第一人稱搞怪載具駕駛艙：重機電單車車頭儀表板 OR F1 方程式 Halo + 碳纖方向盤！
    _drawFpvVehicleCockpit(ctx, W, H, player, engine, bobX, bobY) {
      const silk = player.horse.silk;
      const isF1 = player.vehicle === 'f1';
      const isNarrow = W < 520;
      const fgScale = isNarrow ? 0.72 : 1.0;
      const cx = W * 0.5 + bobX;
      const baseY = H + 4 + bobY;
      const kmh = Math.round(player.speed * 3.6);
      const boosting = player.whipBoostTimer > 0;
      const steerAng = engine.input.up ? 0.16 : engine.input.down ? -0.16 : 0;

      ctx.save();
      ctx.translate(cx, baseY);
      ctx.scale(fgScale, fgScale);
      ctx.translate(-cx, -baseY);

      if (isF1) {
        // 1. 前伸尖銳 F1 車鼻與前翼端板
        ctx.fillStyle = silk.primary;
        ctx.beginPath();
        ctx.moveTo(cx - 72, baseY - 22);
        ctx.lineTo(cx - 28, baseY - 126);
        ctx.lineTo(cx + 28, baseY - 126);
        ctx.lineTo(cx + 72, baseY - 22);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = silk.secondary;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(cx, baseY - 124);
        ctx.lineTo(cx, baseY - 40);
        ctx.stroke();

        // 2. 兩側 F1 前寬胎輪廓
        ctx.fillStyle = '#0f172a';
        this._roundRect(ctx, cx - 235, baseY - 102, 74, 96, 16);
        ctx.fill();
        this._roundRect(ctx, cx + 161, baseY - 102, 74, 96, 16);
        ctx.fill();
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 3;
        ctx.strokeRect(cx - 224, baseY - 94, 52, 82);
        ctx.strokeRect(cx + 172, baseY - 94, 52, 82);

        // 3. 標誌性鈦合金 Halo 防護拱架 (中央立柱 + 頂部弧框)
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 14;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx, baseY - 108);
        ctx.lineTo(cx, baseY - 178);
        ctx.stroke();
        ctx.lineWidth = 12;
        ctx.beginPath();
        ctx.moveTo(cx - 220, baseY - 120);
        ctx.quadraticCurveTo(cx, baseY - 224, cx + 220, baseY - 120);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx - 210, baseY - 123);
        ctx.quadraticCurveTo(cx, baseY - 220, cx + 210, baseY - 123);
        ctx.stroke();

        // 4. F1 碳纖長方形方向盤 (隨轉向微轉 + 彩色換檔 LED + OLED 時速表 + DRS 綠燈！)
        ctx.save();
        ctx.translate(cx, baseY - 46);
        ctx.rotate(steerAng);

        // 方向盤本體
        ctx.fillStyle = '#0f172a';
        this._roundRect(ctx, -96, -54, 192, 92, 16);
        ctx.fill();
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 3;
        ctx.stroke();

        // 頂部 10 顆彩虹換檔轉速 LED
        const litCount = Math.min(10, Math.round((kmh / 165) * 10));
        for (let i = 0; i < 10; i++) {
          const lx = -63 + i * 14;
          const col = i < 4 ? '#22c55e' : i < 7 ? '#ef4444' : '#38bdf8';
          ctx.fillStyle = i < litCount ? col : '#1e293b';
          ctx.beginPath();
          ctx.arc(lx, -41, 4.2, 0, Math.PI * 2);
          ctx.fill();
        }

        // 中央 OLED 遙測螢幕
        ctx.fillStyle = '#020617';
        this._roundRect(ctx, -56, -28, 112, 46, 6);
        ctx.fill();
        ctx.strokeStyle = boosting ? '#4ade80' : '#334155';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.fillStyle = boosting ? '#4ade80' : '#fbbf24';
        ctx.font = 'bold 21px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`${kmh}`, 0, -4);
        ctx.fillStyle = '#94a3b8';
        ctx.font = 'bold 9px sans-serif';
        ctx.fillText(boosting ? 'DRS ACTIVE ⚡' : 'KM/H  ERS', 0, 11);

        // 兩側賽車旋鈕與雙手握把
        ['#ef4444', '#fbbf24', '#38bdf8'].forEach((c, idx) => {
          ctx.fillStyle = c;
          ctx.beginPath();
          ctx.arc(-74, -18 + idx * 18, 5, 0, Math.PI * 2);
          ctx.arc(74, -18 + idx * 18, 5, 0, Math.PI * 2);
          ctx.fill();
        });
        ctx.fillStyle = silk.primary;
        this._roundRect(ctx, -108, -28, 22, 54, 9);
        ctx.fill();
        this._roundRect(ctx, 86, -28, 22, 54, 9);
        ctx.fill();
        ctx.restore();
      } else {
        // 電單車重機第一人稱駕駛艙
        // 1. 流線型車頭整流罩 + 燻黑風鏡
        ctx.fillStyle = 'rgba(15, 23, 42, 0.52)';
        ctx.beginPath();
        ctx.moveTo(cx - 110, baseY - 82);
        ctx.quadraticCurveTo(cx, baseY - 196, cx + 110, baseY - 82);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        ctx.fillStyle = silk.primary;
        ctx.beginPath();
        ctx.moveTo(cx - 150, baseY + 10);
        ctx.quadraticCurveTo(cx - 115, baseY - 94, cx, baseY - 102);
        ctx.quadraticCurveTo(cx + 115, baseY - 94, cx + 150, baseY + 10);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = silk.secondary;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(cx - 95, baseY - 76);
        ctx.quadraticCurveTo(cx, baseY - 96, cx + 95, baseY - 76);
        ctx.stroke();

        // 2. 數碼液晶儀表板 (時速 + 轉速條)
        ctx.fillStyle = '#020617';
        this._roundRect(ctx, cx - 64, baseY - 86, 128, 54, 8);
        ctx.fill();
        ctx.strokeStyle = boosting ? '#f97316' : '#38bdf8';
        ctx.lineWidth = 2;
        ctx.stroke();
        // 轉速條
        const rpmRatio = Math.min(1, kmh / 120);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(cx - 54, baseY - 78, 108, 7);
        ctx.fillStyle = boosting ? '#ef4444' : rpmRatio > 0.78 ? '#f59e0b' : '#22c55e';
        ctx.fillRect(cx - 54, baseY - 78, 108 * rpmRatio, 7);
        ctx.fillStyle = '#fef08a';
        ctx.font = 'bold 22px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`${kmh}`, cx - 6, baseY - 46);
        ctx.fillStyle = '#94a3b8';
        ctx.font = 'bold 9.5px sans-serif';
        ctx.fillText(boosting ? 'NITRO 🔥' : 'km/h', cx + 34, baseY - 48);

        // 3. 分離式跑車手把與雙手手套
        ctx.save();
        ctx.translate(cx, baseY - 26);
        ctx.rotate(steerAng * 0.85);
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 10;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-165, 16);
        ctx.lineTo(-55, -10);
        ctx.moveTo(165, 16);
        ctx.lineTo(55, -10);
        ctx.stroke();
        // 左右黑色橡膠握把 + 騎師賽車手套
        ctx.fillStyle = '#0f172a';
        this._roundRect(ctx, -162, 0, 48, 22, 8);
        ctx.fill();
        this._roundRect(ctx, 114, 0, 48, 22, 8);
        ctx.fill();
        ctx.fillStyle = silk.primary;
        ctx.beginPath();
        ctx.ellipse(-132, 12, 22, 15, -0.2, 0, Math.PI * 2);
        ctx.ellipse(132, 12, 22, 15, 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.restore();
    }

    _drawFpvHudOverlays(ctx, W, H, player, engine) {
      ctx.save();

      // 1. 衝刺速度線 (打鞭或高速時邊緣呈現動感速度線)
      if (player.whipBoostTimer > 0 || player.speed > 17.0) {
        const intensity = player.whipBoostTimer > 0 ? 0.65 : 0.28;
        ctx.strokeStyle = player.whipBoostTimer > 0
          ? `rgba(251, 191, 36, ${intensity})`
          : `rgba(255, 255, 255, ${intensity})`;
        ctx.lineWidth = 2;
        for (let i = 0; i < 16; i++) {
          const ang = (i / 16) * Math.PI * 2 + (engine.elapsedReal * 3);
          const rIn = Math.min(W, H) * 0.44;
          const rOut = Math.max(W, H) * 0.72;
          ctx.beginPath();
          ctx.moveTo(W * 0.5 + Math.cos(ang) * rIn, H * 0.46 + Math.sin(ang) * rIn * 0.75);
          ctx.lineTo(W * 0.5 + Math.cos(ang) * rOut, H * 0.46 + Math.sin(ang) * rOut * 0.75);
          ctx.stroke();
        }
      }

      // 2. 遮擋氣流柔和藍光
      if (player.isDrafting) {
        const draftGrad = ctx.createRadialGradient(W * 0.5, H * 0.5, W * 0.32, W * 0.5, H * 0.5, W * 0.62);
        draftGrad.addColorStop(0, 'rgba(56, 189, 248, 0)');
        draftGrad.addColorStop(1, 'rgba(56, 189, 248, 0.24)');
        ctx.fillStyle = draftGrad;
        ctx.fillRect(0, 0, W, H);
      }

      // 3. 塞車受阻紅光警告與移線提示
      if (player.isBoxed) {
        const pulse = 0.2 + 0.16 * Math.sin(engine.elapsedReal * 14);
        ctx.strokeStyle = `rgba(239, 68, 68, ${pulse + 0.35})`;
        ctx.lineWidth = 8;
        ctx.strokeRect(4, 4, W - 8, H - 8);
        ctx.fillStyle = 'rgba(220, 38, 38, 0.88)';
        this._roundRect(ctx, W * 0.5 - 112, 54, 224, 28, 14);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('⚠️ 前方受阻！按 ◀ / ▶ 移線望空', W * 0.5, 73);
      }

      // 3b. 最後 200 米「車輪鞭」解鎖熱血橫幅 (免睇節奏狂按 Space 必出完美打鞭！)
      const remDist = engine.race.distance - player.x;
      if (!player.finished && remDist <= 200 && remDist > 0 && engine.phase !== 'countdown' && engine.phase !== 'gate_window') {
        const pulse = 0.5 + 0.5 * Math.sin(engine.elapsedReal * 16);
        const by = player.isBoxed ? 88 : 54;
        const bw = W < 520 ? 236 : 300;
        ctx.fillStyle = `rgba(217, 119, 6, ${0.84 + pulse * 0.14})`;
        this._roundRect(ctx, W * 0.5 - bw * 0.5, by, bw, 30, 15);
        ctx.fill();
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = `bold ${W < 520 ? 11.5 : 13}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(
          W < 520 ? '🔥 最後200m 車輪鞭！狂按打鞭！' : '🔥 最後200米 車輪鞭解鎖！狂按 [Space] 必完美！',
          W * 0.5,
          by + 20
        );
      }

      // 4. 側翼對手逼近指示器 (盲點提醒：右轉賽道下，更大 lane 在左側外疊，更小 lane 在右側內欄！)
      for (const r of engine.runners) {
        if (r.isPlayer || r.finished) continue;
        const dz = r.x - player.x;
        if (dz >= -3.8 && dz <= 1.2) {
          const isLeft = r.lane > player.lane;
          const bx = isLeft ? 14 : W - 122;
          const by = H * 0.58 + (dz * -14);
          ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
          this._roundRect(ctx, bx, by, 108, 24, 6);
          ctx.fill();
          ctx.strokeStyle = r.horse.silk.primary;
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.fillStyle = '#fef3c7';
          ctx.font = 'bold 11px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(isLeft ? `◀ ${r.horse.number}號 外側逼近` : `${r.horse.number}號 內側逼近 ▶`, bx + 54, by + 16);
        }
      }

      // 5. 左上角：第一人稱視角徽章 + 內/外欄方向羅盤 (香港右轉賽道：左=外疊、右=內欄！)
      const isNarrow = W < 520;
      const badgeW = isNarrow ? 148 : 205;
      const badgeH = isNarrow ? 34 : 42;
      ctx.fillStyle = 'rgba(10, 20, 30, 0.78)';
      this._roundRect(ctx, 10, 10, badgeW, badgeH, 8);
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.5)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#fbbf24';
      ctx.font = `bold ${isNarrow ? 10 : 11}px sans-serif`;
      ctx.textAlign = 'left';
      ctx.fillText(isNarrow ? '👁️ 第一人稱視角' : '👁️ 騎師第一人稱視角 [按 V 切換]', 18, isNarrow ? 23 : 26);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = `${isNarrow ? 9 : 10}px sans-serif`;
      const laneDesc = player.lane < 1.65 ? '內欄慳位' : player.lane > 4.1 ? '大外疊望空' : `第 ${Math.round(player.lane) + 1} 疊`;
      ctx.fillText(isNarrow ? `◀ 外 ｜ ${laneDesc} ｜ 內 ▶` : `◀ 外疊 ｜ ${laneDesc} ｜ 內欄 ▶`, 18, isNarrow ? 37 : 42);

      ctx.restore();
    }

    _drawBackground(ctx, W, H, skyBottom, venue, engine, camState) {
      const camPx = this.cameraX * PIXELS_PER_METER;
      const scrollSign = camState && camState.dir > 0 ? -1 : 1; // 左→右跑時背景左捲，右→左跑時背景右捲
      const isHomeCam = !camState || camState.isHomeCam;

      // 天空漸層
      const skyGrad = ctx.createLinearGradient(0, 0, 0, skyBottom);
      if (venue.isNight) {
        skyGrad.addColorStop(0, '#070b1a');
        skyGrad.addColorStop(0.55, '#111c36');
        skyGrad.addColorStop(1, '#1e2c4a');
      } else if (venue.surface === 'dirt') {
        skyGrad.addColorStop(0, '#1e5082');
        skyGrad.addColorStop(0.65, '#6aa0c7');
        skyGrad.addColorStop(1, '#d8c5a3');
      } else {
        skyGrad.addColorStop(0, '#15548c');
        skyGrad.addColorStop(0.6, '#4895cf');
        skyGrad.addColorStop(1, '#a9d6f0');
      }
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, W, H);

      // 跑馬地夜賽：繁星 + 銅鑼灣摩天大樓天際線
      if (venue.isNight) {
        for (const s of this.stars) {
          const alpha = 0.4 + 0.5 * Math.sin(engine.elapsedReal * 2 + s.twinkle);
          ctx.fillStyle = `rgba(255,255,240,${alpha.toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(s.x * W, s.y * skyBottom, s.r, 0, Math.PI * 2);
          ctx.fill();
        }
        const tw = this.skylineBuildings.totalWidth;
        const parallaxX = ((scrollSign * camPx * 0.12) % tw + tw) % tw;
        for (let repeat = -1; repeat <= 1; repeat++) {
          const baseOffset = parallaxX + repeat * tw;
          for (const b of this.skylineBuildings.list) {
            const bx = baseOffset + b.x;
            if (bx + b.w < -20 || bx > W + 20) continue;
            const by = skyBottom - b.h;
            ctx.fillStyle = '#0d1526';
            ctx.fillRect(bx, by, b.w, b.h + 18);
            ctx.strokeStyle = 'rgba(99, 136, 196, 0.2)';
            ctx.strokeRect(bx, by, b.w, b.h);
            if (b.hasSpire) {
              ctx.fillStyle = '#ef4444';
              ctx.fillRect(bx + b.w / 2 - 1, by - 14, 2, 14);
            }
            for (const win of b.windows) {
              ctx.fillStyle = win.warm ? 'rgba(251, 191, 36, 0.72)' : 'rgba(125, 211, 252, 0.58)';
              ctx.fillRect(bx + win.wx, by + win.wy, 4, 5);
            }
          }
        }
      } else {
        // 沙田日賽：遠方獅子山/八仙嶺山巒
        ctx.fillStyle = venue.surface === 'dirt' ? '#586d63' : '#3d725b';
        ctx.beginPath();
        ctx.moveTo(0, skyBottom + 16);
        const mountainShift = scrollSign * camPx * 0.06;
        for (let x = 0; x <= W + 40; x += 40) {
          const worldX = x - mountainShift;
          const ridge = Math.sin(worldX * 0.004) * 32 + Math.cos(worldX * 0.011) * 16 + 44;
          ctx.lineTo(x, skyBottom - ridge);
        }
        ctx.lineTo(W, skyBottom + 16);
        ctx.closePath();
        ctx.fill();
      }

      if (isHomeCam) {
        // 最後直路鏡頭：顯示內場巨型鑽石大螢幕 (Diamond Vision) 與對岸沙田／跑馬地看台地標
        const standUnit = 420;
        const standOffset = ((scrollSign * camPx * 0.32) % standUnit + standUnit) % standUnit;
        for (let sx = standOffset - standUnit; sx < W + standUnit; sx += standUnit) {
          ctx.fillStyle = venue.isNight ? '#192638' : '#e2e8f0';
          ctx.fillRect(sx + 10, skyBottom - 44, 285, 58);
          ctx.fillStyle = '#0c4a38';
          ctx.fillRect(sx + 2, skyBottom - 54, 301, 12);
          ctx.fillStyle = '#d4af37';
          ctx.fillRect(sx + 2, skyBottom - 43, 301, 3);
          ctx.fillStyle = venue.isNight ? 'rgba(254, 240, 138, 0.25)' : 'rgba(15, 23, 42, 0.22)';
          ctx.fillRect(sx + 20, skyBottom - 34, 265, 16);
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(sx + 320, skyBottom - 52, 84, 46);
          ctx.strokeStyle = '#d4af37';
          ctx.lineWidth = 2;
          ctx.strokeRect(sx + 320, skyBottom - 52, 84, 46);
          ctx.fillStyle = '#10b981';
          ctx.font = 'bold 10px sans-serif';
          ctx.fillText('HKJC LIVE', sx + 332, skyBottom - 33);
          ctx.fillStyle = '#fbbf24';
          ctx.font = 'bold 11px monospace';
          ctx.fillText(`R${engine.race.raceNumber} ${engine.race.distance}M`, sx + 328, skyBottom - 18);
        }
      } else {
        // 對面直路鏡頭：對面外圍樹林、練馬場馬房與城門河／黃泥涌景觀（一眼即分對面直路 vs 最後直路！）
        const treeUnit = 95;
        const treeOff = ((scrollSign * camPx * 0.28) % treeUnit + treeUnit) % treeUnit;
        for (let tx = treeOff - treeUnit; tx < W + treeUnit; tx += treeUnit) {
          ctx.fillStyle = venue.isNight ? '#0c2c20' : '#1f5f3c';
          ctx.beginPath();
          ctx.arc(tx + 24, skyBottom - 10, 24, Math.PI, 0);
          ctx.arc(tx + 54, skyBottom - 14, 28, Math.PI, 0);
          ctx.arc(tx + 80, skyBottom - 8, 20, Math.PI, 0);
          ctx.fill();
        }
        // 低矮外欄看板
        ctx.fillStyle = venue.isNight ? '#112236' : '#1e3a5f';
        ctx.fillRect(0, skyBottom - 6, W, 14);
        ctx.fillStyle = '#d4af37';
        ctx.fillRect(0, skyBottom - 6, W, 2);
      }

      // 跑馬地夜賽：大型射燈柱與光暈
      if (venue.isNight) {
        const lightSpacing = 280;
        const lOff = ((scrollSign * camPx * 0.5) % lightSpacing + lightSpacing) % lightSpacing;
        for (let lx = lOff - lightSpacing; lx < W + lightSpacing; lx += lightSpacing) {
          ctx.fillStyle = '#334155';
          ctx.fillRect(lx, skyBottom - 105, 5, 118);
          ctx.fillStyle = '#fef9c3';
          ctx.fillRect(lx - 10, skyBottom - 110, 25, 9);
          const cone = ctx.createRadialGradient(lx + 2, skyBottom - 106, 4, lx + 2, skyBottom + 40, 140);
          cone.addColorStop(0, 'rgba(254, 249, 195, 0.32)');
          cone.addColorStop(1, 'rgba(254, 249, 195, 0)');
          ctx.fillStyle = cone;
          ctx.beginPath();
          ctx.moveTo(lx - 12, skyBottom - 102);
          ctx.lineTo(lx - 90, skyBottom + 130);
          ctx.lineTo(lx + 94, skyBottom + 130);
          ctx.lineTo(lx + 16, skyBottom - 102);
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    // 繪製真實彎曲跑道帶 + 內場綠茵 (靠內欄一側) + 外場圍欄區 (靠外欄一側)
    _drawTrackSurface(ctx, W, H, trackTop, trackBottom, venue, race, camState) {
      const trackH = trackBottom - trackTop;
      const isDirt = venue.surface === 'dirt';
      const step = 18;

      // 1. 依螢幕 X 採樣彎道弧線點集，讓整個跑道在轉彎時呈現流暢真實弧度！
      const pts = [];
      for (let sx = -step; sx <= W + step; sx += step) {
        const wx = this._sideScreenToWorldX(sx, W, camState.dir);
        const by = this._sideBendOffsetY(wx, race, camState, H) + this.sideCamYOffset;
        pts.push({ sx, wx, topY: trackTop + by, botY: trackBottom + by });
      }

      // 內場草坪與外場底色 (明確區分哪一邊係「內欄靠內場」vs「外欄靠場外」!)
      const infieldCol = venue.isNight ? '#0a3320' : '#14532d';
      const outerApronCol = venue.isNight ? '#0f172a' : '#263547';
      const topSideCol = camState.innerAtTop ? infieldCol : outerApronCol;
      const botSideCol = camState.innerAtTop ? outerApronCol : infieldCol;

      // 填滿跑道上方區域 (至天際線)
      ctx.fillStyle = topSideCol;
      ctx.beginPath();
      ctx.moveTo(pts[0].sx, Math.round(H * 0.35));
      for (const pt of pts) ctx.lineTo(pt.sx, pt.topY);
      ctx.lineTo(pts[pts.length - 1].sx, Math.round(H * 0.35));
      ctx.closePath();
      ctx.fill();

      // 填滿跑道下方區域 (至底部邊緣)
      ctx.fillStyle = botSideCol;
      ctx.beginPath();
      ctx.moveTo(pts[0].sx, H + 10);
      for (const pt of pts) ctx.lineTo(pt.sx, pt.botY);
      ctx.lineTo(pts[pts.length - 1].sx, H + 10);
      ctx.closePath();
      ctx.fill();

      // 2. 繪製彎曲跑道主體與跟隨世界座標的剪草紋 / 泥地條紋
      const stripeMeters = 5.5;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const midWx = (a.wx + b.wx) * 0.5;
        const alt = Math.floor(midWx / stripeMeters) % 2 === 0;
        if (isDirt) {
          ctx.fillStyle = alt ? '#b98852' : '#c6955e';
        } else if (venue.isNight) {
          ctx.fillStyle = alt ? '#145a32' : '#1b7240';
        } else {
          ctx.fillStyle = alt ? '#1f7a43' : '#279151';
        }
        ctx.beginPath();
        ctx.moveTo(a.sx, a.topY);
        ctx.lineTo(b.sx + 0.6, b.topY);
        ctx.lineTo(b.sx + 0.6, b.botY);
        ctx.lineTo(a.sx, a.botY);
        ctx.closePath();
        ctx.fill();
      }

      // 3. 內欄靠內側鋪設一條細膩亮綠「內欄草邊帶」(讓玩家一眼鎖定內欄慳位線！)
      ctx.strokeStyle = 'rgba(74, 222, 128, 0.35)';
      ctx.lineWidth = 6;
      ctx.beginPath();
      pts.forEach((pt, idx) => {
        const y = camState.innerAtTop ? (pt.topY + 4) : (pt.botY - 4);
        if (idx === 0) ctx.moveTo(pt.sx, y);
        else ctx.lineTo(pt.sx, y);
      });
      ctx.stroke();

      // 4. 彎曲 7 條跑道虛線分道線
      ctx.strokeStyle = isDirt ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.12)';
      ctx.setLineDash([10, 14]);
      ctx.lineWidth = 1;
      for (let laneIdx = 1; laneIdx < HKRaceEngine.NUM_LANES; laneIdx++) {
        const frac = laneIdx / HKRaceEngine.NUM_LANES;
        ctx.beginPath();
        pts.forEach((pt, idx) => {
          const ly = pt.topY + frac * trackH;
          if (idx === 0) ctx.moveTo(pt.sx, ly);
          else ctx.lineTo(pt.sx, ly);
        });
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    _drawTrackMarkers(ctx, W, H, trackTop, trackBottom, race, engine, camState) {
      const dist = race.distance;
      const toScreenX = (m) => this._sideWorldToScreenX(m, W, camState.dir);
      const getBandY = (m) => this._sideBendOffsetY(m, race, camState, H) + this.sideCamYOffset;

      // 1. 距離標誌牌 (每 200 米一支紅白距離柱，豎立於內欄一側！)
      for (let m = 200; m < dist; m += 200) {
        const rem = dist - m;
        const sx = toScreenX(m);
        if (sx < -45 || sx > W + 45) continue;
        const by = getBandY(m);
        const tTop = trackTop + by;
        const tBot = trackBottom + by;

        // 場地微線
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(sx, tTop);
        ctx.lineTo(sx, tBot);
        ctx.stroke();

        // 距離牌固定豎立於「內欄」一側，強化內欄辨識！
        const poleBaseY = camState.innerAtTop ? tTop : tBot;
        const dirY = camState.innerAtTop ? -1 : 1;
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(sx - 2, poleBaseY + (dirY < 0 ? -28 : 2), 4, 26);
        ctx.fillStyle = rem <= 400 ? '#dc2626' : '#0f5132';
        const boardY = dirY < 0 ? poleBaseY - 38 : poleBaseY + 12;
        ctx.fillRect(sx - 20, boardY, 40, 17);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1;
        ctx.strokeRect(sx - 20, boardY, 40, 17);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`${rem}m`, sx, boardY + 12);
      }

      // 2. 起步閘廂 (x = 0，依目前鏡頭方向朝前開閘！)
      const gateX = toScreenX(0);
      if (gateX > -80 && gateX < W + 80) {
        const by = getBandY(0);
        const tTop = trackTop + by;
        const tBot = trackBottom + by;
        const backOff = camState.dir > 0 ? -18 : 10;
        const doorOff = camState.dir > 0 ? 14 : -14;
        ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
        ctx.fillRect(gateX + backOff, tTop - 10, 8, tBot - tTop + 16);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(gateX - 22, tTop - 20, 44, 14);
        ctx.fillStyle = '#fbbf24';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('START', gateX, tTop - 10);

        if (engine.phase === 'countdown') {
          ctx.strokeStyle = '#e2e8f0';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(gateX + doorOff, tTop);
          ctx.lineTo(gateX + doorOff, tBot);
          ctx.stroke();
        }
      }

      // 3. 終點線 (Winning Post，只於最後直路鏡頭顯示，位於左側 x = dist！)
      if (camState.isHomeCam) {
        const finishX = toScreenX(dist);
        if (finishX > -60 && finishX < W + 60) {
          const by = getBandY(dist);
          const tTop = trackTop + by;
          const tBot = trackBottom + by;
          const sq = 10;
          for (let y = tTop; y < tBot; y += sq) {
            const odd = Math.floor((y - tTop) / sq) % 2 === 0;
            ctx.fillStyle = odd ? '#ffffff' : '#dc2626';
            ctx.fillRect(finishX - 6, y, 6, Math.min(sq, tBot - y));
            ctx.fillStyle = odd ? '#dc2626' : '#ffffff';
            ctx.fillRect(finishX, y, 6, Math.min(sq, tBot - y));
          }

          ctx.fillStyle = '#dc2626';
          ctx.fillRect(finishX - 3, tTop - 52, 6, 52);
          ctx.beginPath();
          ctx.arc(finishX, tTop - 56, 10, 0, Math.PI * 2);
          ctx.fillStyle = '#fbbf24';
          ctx.fill();
          ctx.strokeStyle = '#dc2626';
          ctx.lineWidth = 2;
          ctx.stroke();

          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 11px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('終點', finishX, tTop - 70);
        }
      }

      ctx.textAlign = 'left';
    }

    // 繪製明確區分的「內欄 (純白跑道欄 + 翠綠內欄標示)」與「外欄 (深藍金邊圍欄 + 外欄標示)」
    _drawCurvedRail(ctx, W, H, baseY, isTopEdge, isInnerRail, race, camState, venue) {
      const step = 18;
      const pts = [];
      for (let sx = -step; sx <= W + step; sx += step) {
        const wx = this._sideScreenToWorldX(sx, W, camState.dir);
        const by = this._sideBendOffsetY(wx, race, camState, H) + this.sideCamYOffset;
        pts.push({ sx, wx, y: baseY + by });
      }

      ctx.save();
      if (isInnerRail) {
        // 內欄：經典香港馬會純白跑道護欄 + 內欄支柱 + 綠色「內欄」指示牌
        ctx.fillStyle = '#ffffff';
        const postMeters = 4.5;
        const firstM = Math.floor(Math.min(pts[0].wx, pts[pts.length - 1].wx) / postMeters) * postMeters;
        const lastM = Math.ceil(Math.max(pts[0].wx, pts[pts.length - 1].wx) / postMeters) * postMeters;
        for (let m = firstM; m <= lastM; m += postMeters) {
          const sx = this._sideWorldToScreenX(m, W, camState.dir);
          if (sx < -10 || sx > W + 10) continue;
          const py = baseY + this._sideBendOffsetY(m, race, camState, H) + this.sideCamYOffset;
          ctx.fillRect(sx - 1.5, isTopEdge ? py - 5 : py, 3, 10);
        }
        // 主白欄橫桿
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        pts.forEach((pt, idx) => {
          const y = isTopEdge ? pt.y - 3 : pt.y + 3;
          if (idx === 0) ctx.moveTo(pt.sx, y);
          else ctx.lineTo(pt.sx, y);
        });
        ctx.stroke();

        // 內欄翠綠邊線 + 沿途「內欄」小牌
        ctx.strokeStyle = '#22c55e';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        pts.forEach((pt, idx) => {
          const y = isTopEdge ? pt.y - 6 : pt.y + 6;
          if (idx === 0) ctx.moveTo(pt.sx, y);
          else ctx.lineTo(pt.sx, y);
        });
        ctx.stroke();

        const tagMeters = 16;
        const firstTag = Math.floor(Math.min(pts[0].wx, pts[pts.length - 1].wx) / tagMeters) * tagMeters;
        for (let m = firstTag; m <= lastM; m += tagMeters) {
          const sx = this._sideWorldToScreenX(m, W, camState.dir);
          if (sx < 30 || sx > W - 30) continue;
          const py = baseY + this._sideBendOffsetY(m, race, camState, H) + this.sideCamYOffset;
          const ty = isTopEdge ? py - 15 : py + 9;
          ctx.fillStyle = 'rgba(6, 78, 59, 0.88)';
          this._roundRect(ctx, sx - 20, ty - 6, 40, 12, 3);
          ctx.fill();
          ctx.fillStyle = '#86efac';
          ctx.font = 'bold 8.5px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('內欄', sx, ty + 3);
        }
      } else {
        // 外欄：深藍金邊馬場外圍廣告圍欄 + 沿途「外欄」小牌
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 7;
        ctx.beginPath();
        pts.forEach((pt, idx) => {
          const y = isTopEdge ? pt.y - 3 : pt.y + 4;
          if (idx === 0) ctx.moveTo(pt.sx, y);
          else ctx.lineTo(pt.sx, y);
        });
        ctx.stroke();

        ctx.strokeStyle = '#d4af37';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        pts.forEach((pt, idx) => {
          const y = isTopEdge ? pt.y - 6 : pt.y + 1;
          if (idx === 0) ctx.moveTo(pt.sx, y);
          else ctx.lineTo(pt.sx, y);
        });
        ctx.stroke();

        const tagMeters = 18;
        const firstTag = Math.floor(Math.min(pts[0].wx, pts[pts.length - 1].wx) / tagMeters) * tagMeters;
        const lastM = Math.ceil(Math.max(pts[0].wx, pts[pts.length - 1].wx) / tagMeters) * tagMeters;
        for (let m = firstTag; m <= lastM; m += tagMeters) {
          const sx = this._sideWorldToScreenX(m, W, camState.dir);
          if (sx < 30 || sx > W - 30) continue;
          const py = baseY + this._sideBendOffsetY(m, race, camState, H) + this.sideCamYOffset;
          const ty = isTopEdge ? py - 14 : py + 11;
          ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
          this._roundRect(ctx, sx - 20, ty - 6, 40, 12, 3);
          ctx.fill();
          ctx.fillStyle = '#fde68a';
          ctx.font = 'bold 8.5px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('外欄', sx, ty + 3);
        }
      }
      ctx.restore();
    }

    _drawSideCameraBadge(ctx, W, H, camState, engine) {
      const isNarrow = W < 520;
      ctx.save();

      // 彎道頂點機位切換柔焦轉場
      if (this.camCutFlashTimer > 0) {
        const alpha = Math.min(0.45, this.camCutFlashTimer * 1.25);
        ctx.fillStyle = `rgba(4, 12, 22, ${alpha.toFixed(2)})`;
        ctx.fillRect(0, 0, W, H);
        if (this.camCutLabel) {
          ctx.fillStyle = 'rgba(10, 24, 38, 0.92)';
          const bw = isNarrow ? 210 : 250;
          this._roundRect(ctx, W * 0.5 - bw * 0.5, H * 0.16, bw, 28, 14);
          ctx.fill();
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 1.4;
          ctx.stroke();
          ctx.fillStyle = '#fde68a';
          ctx.font = `bold ${isNarrow ? 11 : 12.5}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText(this.camCutLabel, W * 0.5, H * 0.16 + 18);
        }
      }

      // 左上角直播鏡頭與內外欄方位膠囊 (重播模式時排於 REPLAY 標章下方，永不重疊)
      const bx = 10;
      const by = engine.isReplay ? (isNarrow ? 50 : 60) : 10;
      const dirTxt = camState.dir > 0 ? '左→右' : '右→左';
      const railTxt = camState.innerAtTop ? '上:內欄 / 下:外欄' : '上:外欄 / 下:內欄';
      const fullTxt = isNarrow
        ? `${camState.stageTag}｜${camState.innerAtTop ? '上內欄' : '下內欄'}`
        : `${camState.stageTag} (${dirTxt})｜${railTxt}`;
      ctx.font = `bold ${isNarrow ? 9.5 : 11}px sans-serif`;
      const tw = ctx.measureText(fullTxt).width + 18;
      ctx.fillStyle = camState.inBend ? 'rgba(14, 116, 144, 0.88)' : 'rgba(7, 17, 26, 0.80)';
      this._roundRect(ctx, bx, by, tw, isNarrow ? 22 : 25, 7);
      ctx.fill();
      ctx.strokeStyle = camState.inBend ? '#38bdf8' : 'rgba(212, 175, 55, 0.5)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'left';
      ctx.fillText(fullTxt, bx + 9, by + (isNarrow ? 14.5 : 16.5));
      ctx.restore();
    }

    _drawParticles(ctx, W, H, trackTop, trackH, particles, race, camState) {
      for (const p of particles) {
        const sx = this._sideWorldToScreenX(p.x, W, camState.dir);
        if (sx < -20 || sx > W + 20) continue;
        const laneNorm = (p.lane + 0.5) / HKRaceEngine.NUM_LANES;
        const visualRatio = camState.innerAtTop ? laneNorm : (1 - laneNorm);
        const by = this._sideBendOffsetY(p.x, race, camState, H) + this.sideCamYOffset;
        const sy = (trackTop + by) + visualRatio * trackH + 10;
        const alpha = Math.max(0, p.life / p.maxLife);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(sx, sy, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    // 繪製精細動態奔馳馬匹與騎師 (隨真實彎道弧線上下跟隨、微幅傾身，並隨對面/最後直路切換正確奔跑方向！)
    _drawHorseAndJockey(ctx, W, H, runner, trackTop, trackH, isNight, engine, race, camState) {
      const sx = this._sideWorldToScreenX(runner.x, W, camState.dir);
      if (sx < -95 || sx > W + 95) return;

      const laneNorm = (runner.lane + 0.52) / HKRaceEngine.NUM_LANES;
      const visualRatio = camState.innerAtTop ? laneNorm : (1 - laneNorm);
      const by = this._sideBendOffsetY(runner.x, race, camState, H) + this.sideCamYOffset;
      const sy = (trackTop + by) + visualRatio * trackH;
      // 透視縮放：越靠畫面下方(近鏡頭)馬匹略大
      const scale = 0.84 + visualRatio * 0.24;

      // 彎道順滑傾角 (跟隨跑道彎曲切線自然傾斜)
      const yPrev = this._sideBendOffsetY(runner.x - 3, race, camState, H);
      const yNext = this._sideBendOffsetY(runner.x + 3, race, camState, H);
      const bendRot = Math.max(-0.16, Math.min(0.16, Math.atan2(yNext - yPrev, 6 * PIXELS_PER_METER))) * camState.dir;

      const phase = runner.stridePhase;
      const isVeh = runner.vehicle === 'moto' || runner.vehicle === 'f1';
      const bob = isVeh
        ? Math.sin(phase * 3) * (runner.speed > 1 ? 0.6 : 0.1)
        : Math.sin(phase * 2) * (runner.speed > 1 ? 2.6 : 0.4);
      const coat = runner.horse.coat;
      const silk = runner.horse.silk;

      ctx.save();
      ctx.translate(sx, sy + bob);
      ctx.rotate(bendRot);
      // 對面直路 dir=+1 朝右、最後直路 dir=-1 朝左；文字局部正向不鏡像！
      ctx.scale(camState.dir * scale, scale);

      // 1. 地面陰影
      ctx.fillStyle = isNight ? 'rgba(0,0,0,0.45)' : 'rgba(0,0,0,0.28)';
      ctx.beginPath();
      ctx.ellipse(-2, 16 - bob * 0.6, isVeh && runner.vehicle === 'f1' ? 35 : 26, 6, 0, 0, Math.PI * 2);
      ctx.fill();

      // 2. 玩家座騎 / 投注馬匹底部光環
      if (runner.isPlayer) {
        ctx.strokeStyle = runner.isBoxed ? '#ef4444' : (runner.whipBoostTimer > 0 ? '#fbbf24' : '#38bdf8');
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.ellipse(-2, 16 - bob * 0.6, isVeh && runner.vehicle === 'f1' ? 39 : 30, 8, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (runner.isBacked) {
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(-2, 16 - bob * 0.6, 28, 7, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 3. 遮擋防風線 / 衝刺殘影線
      if (runner.isPlayer && runner.isDrafting) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(28, -14);
        ctx.quadraticCurveTo(36, -4, 28, 6);
        ctx.stroke();
      }
      if (runner.whipBoostTimer > 0) {
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.7)';
        ctx.lineWidth = 2;
        for (let i = 0; i < 3; i++) {
          ctx.beginPath();
          ctx.moveTo(-36 - i * 8, -10 + i * 7);
          ctx.lineTo(-54 - i * 10, -10 + i * 7);
          ctx.stroke();
        }
      }

      if (isVeh) {
        this._drawSideVehicleSprite(ctx, runner.vehicle, silk, runner.horse.number, phase, runner.whipBoostTimer > 0, camState.dir < 0);
      } else {
      // 4. 奔跑四肢 (後左、前左先畫在身後)
      const strideAmp = runner.speed > 1 ? 1 : 0.05;
      const drawLeg = (ox, oy, ang1, ang2, color) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 3.6;
        ctx.lineCap = 'round';
        const kneeX = ox + Math.sin(ang1) * 11;
        const kneeY = oy + Math.cos(ang1) * 11;
        const hoofX = kneeX + Math.sin(ang2) * 10;
        const hoofY = kneeY + Math.cos(ang2) * 10;
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.lineTo(kneeX, kneeY);
        ctx.lineTo(hoofX, hoofY);
        ctx.stroke();
        // 馬蹄
        ctx.fillStyle = '#111827';
        ctx.beginPath();
        ctx.arc(hoofX, hoofY, 2, 0, Math.PI * 2);
        ctx.fill();
      };

      const fl1 = Math.sin(phase) * 0.75 * strideAmp;
      const fl2 = Math.sin(phase - 0.8) * 0.9 * strideAmp;
      const rl1 = Math.sin(phase + Math.PI * 0.85) * 0.75 * strideAmp;
      const rl2 = Math.sin(phase + Math.PI * 0.85 - 0.7) * 0.8 * strideAmp;

      // 遠側雙腿 (較深色)
      drawLeg(-14, 2, rl1 * 0.85 - 0.2, rl2 * 0.85 - 0.3, coat.mane);
      drawLeg(14, 2, fl1 * 0.85 + 0.25, fl2 * 0.85 + 0.1, coat.mane);

      // 5. 飄揚馬尾
      ctx.strokeStyle = coat.mane;
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-21, -5);
      ctx.quadraticCurveTo(-32, -8 + Math.sin(phase * 2) * 4, -38, 1 + Math.cos(phase * 2) * 3);
      ctx.stroke();

      // 6. 馬身軀幹
      ctx.fillStyle = coat.body;
      ctx.beginPath();
      ctx.ellipse(0, -3, 22, 10.5, 0, 0, Math.PI * 2);
      ctx.fill();
      // 肌肉高光
      ctx.fillStyle = coat.highlight;
      ctx.beginPath();
      ctx.ellipse(-2, -6, 15, 4.5, -0.05, 0, Math.PI * 2);
      ctx.fill();

      // 7. 頸部與馬頭 (隨步頻擺動)
      const headBob = Math.sin(phase * 2 - 0.5) * 2.2 * strideAmp;
      ctx.fillStyle = coat.body;
      ctx.beginPath();
      ctx.moveTo(13, -7);
      ctx.lineTo(25, -20 + headBob);
      ctx.lineTo(31, -16 + headBob);
      ctx.lineTo(20, 2);
      ctx.closePath();
      ctx.fill();
      // 鬃毛
      ctx.strokeStyle = coat.mane;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(13, -9);
      ctx.lineTo(24, -21 + headBob);
      ctx.stroke();
      // 馬頭與馬嘴
      ctx.fillStyle = coat.body;
      ctx.beginPath();
      ctx.moveTo(23, -21 + headBob);
      ctx.lineTo(36, -15 + headBob);
      ctx.lineTo(34, -10 + headBob);
      ctx.lineTo(24, -13 + headBob);
      ctx.closePath();
      ctx.fill();
      // 耳朵
      ctx.beginPath();
      ctx.moveTo(24, -21 + headBob);
      ctx.lineTo(26, -26 + headBob);
      ctx.lineTo(28, -20 + headBob);
      ctx.fill();
      // 韁繩
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(33, -12 + headBob);
      ctx.lineTo(13, -17);
      ctx.stroke();

      // 8. 近側雙腿
      drawLeg(-12, 3, -rl1 - 0.1, -rl2 - 0.25, coat.body);
      drawLeg(15, 3, -fl1 + 0.15, -fl2 + 0.05, coat.body);

      // 9. 鞍布與馬匹號碼 (香港賽馬特色白底黑字鞍布，局部正向繪製數字不倒轉！)
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-10, -11, 16, 11);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.strokeRect(-10, -11, 16, 11);
      ctx.save();
      ctx.translate(-2, -2.5);
      if (camState.dir < 0) ctx.scale(-1, 1);
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 9px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(runner.horse.number), 0, 0);
      ctx.restore();

      // 10. 騎師 (穿著該馬專屬綵衣 + 頭盔)
      // 馬褲
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.moveTo(-4, -11);
      ctx.lineTo(4, -11);
      ctx.lineTo(1, -5);
      ctx.lineTo(-6, -7);
      ctx.closePath();
      ctx.fill();
      // 馬靴
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(-1, -6, 5, 6);
      // 騎師身體 (前傾蹲姿)
      ctx.fillStyle = silk.primary;
      ctx.beginPath();
      ctx.ellipse(2, -17, 9, 5.5, -0.35, 0, Math.PI * 2);
      ctx.fill();
      // 綵衣副色斜帶/條紋
      ctx.strokeStyle = silk.secondary;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(-3, -15);
      ctx.lineTo(7, -19);
      ctx.stroke();
      // 騎師手臂
      ctx.strokeStyle = silk.primary;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(6, -18);
      ctx.lineTo(14, -16);
      ctx.stroke();
      // 頭盔與帽色
      ctx.fillStyle = '#fde68a'; // 臉部
      ctx.beginPath();
      ctx.arc(12, -22, 3.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = silk.cap;
      ctx.beginPath();
      ctx.arc(11.5, -23.5, 4.4, Math.PI, 0);
      ctx.fill();
      ctx.fillStyle = '#0f172a'; // 帽舌
      ctx.fillRect(14, -24, 4, 1.5);

      // 揮鞭動畫
      if (runner.whipAnimTimer > 0) {
        const swing = Math.sin(runner.whipAnimTimer * 26) * 0.9;
        ctx.strokeStyle = '#111827';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-2, -16);
        ctx.lineTo(-16 + Math.cos(swing) * 4, -26 + Math.sin(swing) * 8);
        ctx.stroke();
      }
      } // end horse vs vehicle

      // 11. 頭頂標籤 (玩家 / 聯機對手 / 投注馬匹 / 編號牌，局部正向繪製文字不鏡像！)
      const vehIcon = runner.vehicle === 'f1' ? '🏎️' : runner.vehicle === 'moto' ? '🏍️' : '★';
      const tagY = -36;
      ctx.save();
      if (camState.dir < 0) ctx.scale(-1, 1);
      if (runner.isPlayer) {
        const pTxt = `${vehIcon} ${runner.horse.number} 你`;
        ctx.font = 'bold 10px sans-serif';
        const pTw = Math.max(48, ctx.measureText(pTxt).width + 10);
        ctx.fillStyle = runner.isBoxed ? '#dc2626' : '#f59e0b';
        this._roundRect(ctx, -pTw * 0.5, tagY - 12, pTw, 16, 4);
        ctx.fill();
        ctx.fillStyle = '#0f172a';
        ctx.textAlign = 'center';
        ctx.fillText(pTxt, 0, tagY - 0.5);
      } else if (runner.humanPlayerName) {
        const txt = `${runner.vehicle === 'f1' ? '🏎️' : runner.vehicle === 'moto' ? '🏍️' : '👤'} ${runner.humanPlayerName}`;
        ctx.font = 'bold 9.5px sans-serif';
        const tw = Math.max(46, ctx.measureText(txt).width + 10);
        ctx.fillStyle = 'rgba(16, 185, 129, 0.92)';
        this._roundRect(ctx, -tw * 0.5, tagY - 11, tw, 15, 4);
        ctx.fill();
        ctx.fillStyle = '#062016';
        ctx.textAlign = 'center';
        ctx.fillText(txt, 0, tagY - 0.5);
      } else if (runner.isBacked) {
        ctx.fillStyle = 'rgba(245, 158, 11, 0.92)';
        this._roundRect(ctx, -24, tagY - 11, 48, 15, 4);
        ctx.fill();
        ctx.fillStyle = '#111827';
        ctx.font = 'bold 9.5px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`🎫 ${runner.horse.number}號`, 0, tagY - 0.5);
      } else {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
        this._roundRect(ctx, -11, tagY - 9, 22, 13, 3);
        ctx.fill();
        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 9px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(String(runner.horse.number), 0, tagY + 0.5);
      }
      ctx.restore();

      ctx.restore();
    }

    // 統一香港馬場跑道幾何參數 (沙田 1900m 順時針大圈 + 1000m 直路跑道；跑馬地 1450m 順時針緊湊夜賽圈)
    _getTrackProfile(venue, dist) {
      const isHV = venue.id === 'hv_turf';
      const isStraight = venue.id === 'st_turf' && dist === 1000;
      const lapLen = isHV ? 1450 : 1900;
      const straightLen = venue.straightLength;
      const homeBendLen = isHV ? 388 : 470;
      const backStraightLen = isHV ? 360 : 500;
      const firstBendLen = lapLen - straightLen - homeBendLen - backStraightLen;
      return { isHV, isStraight, lapLen, straightLen, homeBendLen, backStraightLen, firstBendLen };
    }

    _isPointInBend(venue, dist, remaining) {
      const p = this._getTrackProfile(venue, dist);
      if (p.isStraight || remaining <= 0) return false;
      const s = ((remaining % p.lapLen) + p.lapLen) % p.lapLen;
      if (s > p.straightLen && s < p.straightLen + p.homeBendLen) return true;
      if (s > p.straightLen + p.homeBendLen + p.backStraightLen) return true;
      return false;
    }

    // 依「尚餘距離 rem」與「跑道線 lane (0=內欄..6=外疊)」計算馬場環形跑道上的精準螢幕座標
    // 180° 實景朝向（真實香港沙田／跑馬地看台地圖）：下方為最後直路（右 → 左衝線），終點線位於左下方，順時針右轉！
    _sampleOvalPoint(rem, laneNorm, geom, profile) {
      const { cx, cy, halfS, rx, ry, trackWidth } = geom;
      // radialOff: 負值靠內欄，正值靠外疊
      const radialOff = (laneNorm - 0.5) * trackWidth * 0.72;

      if (profile.isStraight) {
        // 沙田 1000m 經典直路賽：下方直路由右側起點直衝左下方終點線 (右 → 左！)
        const frac = Math.max(0, Math.min(1, 1 - rem / 1000));
        const x0 = cx + halfS + rx * 0.92;
        const x1 = cx - halfS;
        return {
          x: x0 + (x1 - x0) * frac,
          y: (cy + ry) + radialOff,
          nx: 0,
          ny: 1
        };
      }

      const s = ((rem % profile.lapLen) + profile.lapLen) % profile.lapLen;
      const s1 = profile.straightLen;
      const s2 = s1 + profile.homeBendLen;
      const s3 = s2 + profile.backStraightLen;

      if (s <= s1) {
        // 最後直路 (底部，前進方向由右至左 ← 衝向左下方終點柱！)
        const t = s / Math.max(1, s1); // 0=終點(左下), 1=入直路(右下)
        return {
          x: (cx - halfS) + (2 * halfS) * t,
          y: (cy + ry) + radialOff,
          nx: 0,
          ny: 1
        };
      } else if (s <= s2) {
        // 最後大彎位 (右側順時針右轉彎：由右上轉落右下)
        const t = (s - s1) / Math.max(1, profile.homeBendLen);
        const theta = Math.PI * 0.5 - t * Math.PI; // +pi/2 -> -pi/2
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);
        return {
          x: (cx + halfS) + cosT * (rx + radialOff),
          y: cy + sinT * (ry + radialOff),
          nx: cosT,
          ny: sinT
        };
      } else if (s <= s3) {
        // 對面直路 (頂部，前進方向由左至右 →)
        const t = (s - s2) / Math.max(1, profile.backStraightLen);
        return {
          x: (cx + halfS) - (2 * halfS) * t,
          y: (cy - ry) - radialOff,
          nx: 0,
          ny: -1
        };
      } else {
        // 首彎 (左側順時針右轉彎：由左下轉上左上)
        const t = (s - s3) / Math.max(1, profile.firstBendLen);
        const theta = -Math.PI * 0.5 - t * Math.PI; // -pi/2 -> -3pi/2
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);
        return {
          x: (cx - halfS) + cosT * (rx + radialOff),
          y: cy + sinT * (ry + radialOff),
          nx: cosT,
          ny: sinT
        };
      }
    }

    // 繪製環形跑道路徑 (標準順時針右轉馬場橢圓)
    _traceOvalLoop(ctx, cx, cy, halfS, rx, ry) {
      ctx.beginPath();
      ctx.moveTo(cx - halfS, cy - ry);
      ctx.lineTo(cx + halfS, cy - ry);
      ctx.ellipse(cx + halfS, cy, rx, ry, 0, -Math.PI * 0.5, Math.PI * 0.5, false);
      ctx.lineTo(cx - halfS, cy + ry);
      ctx.ellipse(cx - halfS, cy, rx, ry, 0, Math.PI * 0.5, Math.PI * 1.5, false);
      ctx.closePath();
    }

    // 真實馬場環形跑道實景小地圖 (右上角：完整呈現右轉橢圓跑道、彎位、最後直路與即時馬匹位置)
    _drawMiniMap(ctx, W, engine) {
      const isNarrow = W < 520;
      const mapW = isNarrow ? Math.min(154, Math.round(W * 0.42)) : Math.min(226, Math.round(W * 0.30));
      const mapH = isNarrow ? 84 : 114;
      const mx = W - mapW - 10;
      const my = 10;
      const race = engine.race;
      const venue = race.venue;
      const dist = race.distance;
      const profile = this._getTrackProfile(venue, dist);

      ctx.save();
      // 卡片外框
      ctx.fillStyle = 'rgba(7, 17, 26, 0.84)';
      this._roundRect(ctx, mx, my, mapW, mapH, 10);
      ctx.fill();
      ctx.strokeStyle = 'rgba(212, 175, 55, 0.58)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // 頂部標題列：馬場途程 + 方向標示
      ctx.font = `bold ${isNarrow ? 9.5 : 10.5}px sans-serif`;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(`${venue.shortName} ${dist}m`, mx + 9, my + (isNarrow ? 12 : 14));
      ctx.textAlign = 'right';
      ctx.fillStyle = '#fbbf24';
      ctx.fillText(profile.isStraight ? '⬅ 直路' : '↻ 右轉', mx + mapW - 9, my + (isNarrow ? 12 : 14));

      // 環形跑道幾何參數 (沙田長橢圓 / 跑馬地緊湊短圈)
      const headerH = isNarrow ? 17 : 20;
      const innerH = mapH - headerH - 6;
      const cx = mx + mapW * 0.5;
      const cy = my + headerH + innerH * 0.52;
      const trackWidth = isNarrow ? 9 : 11.5;
      const ry = Math.max(15, innerH * 0.37);
      const rx = profile.isHV ? ry * 0.94 : ry * 1.02;
      const halfS = Math.max(14, (mapW * 0.5) - rx - (isNarrow ? 13 : 17));
      const geom = { cx, cy, halfS, rx, ry, trackWidth };

      const isDirt = venue.surface === 'dirt';
      const turfBandCol = isDirt ? '#926234' : (venue.isNight ? '#14532d' : '#15803d');
      const infieldCol = venue.isNight ? 'rgba(10, 32, 24, 0.9)' : 'rgba(13, 48, 32, 0.85)';

      // 1. 內場草坪底色 + 完整馬場環形跑道
      ctx.save();
      this._traceOvalLoop(ctx, cx, cy, halfS, Math.max(4, rx - trackWidth * 0.5), Math.max(4, ry - trackWidth * 0.5));
      ctx.fillStyle = infieldCol;
      ctx.fill();

      this._traceOvalLoop(ctx, cx, cy, halfS, rx, ry);
      ctx.strokeStyle = profile.isStraight ? 'rgba(255,255,255,0.14)' : turfBandCol;
      ctx.lineWidth = trackWidth;
      ctx.stroke();

      // 內欄與外欄白色細線
      ctx.lineWidth = 1;
      ctx.strokeStyle = profile.isStraight ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.42)';
      this._traceOvalLoop(ctx, cx, cy, halfS, rx + trackWidth * 0.5, ry + trackWidth * 0.5);
      ctx.stroke();
      this._traceOvalLoop(ctx, cx, cy, halfS, Math.max(3, rx - trackWidth * 0.5), Math.max(3, ry - trackWidth * 0.5));
      ctx.stroke();
      ctx.restore();

      const leader = engine.getLeader();
      const leadRem = Math.max(0, dist - (leader ? leader.x : 0));
      const sLead = ((leadRem % profile.lapLen) + profile.lapLen) % profile.lapLen;
      const inHomeBend = !profile.isStraight && leadRem > 0 && sLead > profile.straightLen && sLead < profile.straightLen + profile.homeBendLen;
      const inFirstBend = !profile.isStraight && leadRem > 0 && sLead > profile.straightLen + profile.homeBendLen + profile.backStraightLen;
      const leaderInBend = inHomeBend || inFirstBend;

      // 2. 高亮本場實際賽道段 (直路賽繪製 1000m 延伸直路跑道；環形賽高亮起點至終點與金色最後直路!)
      if (profile.isStraight) {
        const pStart = this._sampleOvalPoint(1000, 0.5, geom, profile);
        const pStraightStart = this._sampleOvalPoint(profile.straightLen, 0.5, geom, profile);
        const pFinish = this._sampleOvalPoint(0, 0.5, geom, profile);
        ctx.lineCap = 'round';
        ctx.strokeStyle = turfBandCol;
        ctx.lineWidth = trackWidth;
        ctx.beginPath();
        ctx.moveTo(pStart.x, pStart.y);
        ctx.lineTo(pFinish.x, pFinish.y);
        ctx.stroke();

        // 最後直路金色高亮
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
        ctx.lineWidth = trackWidth * 0.48;
        ctx.beginPath();
        ctx.moveTo(pStraightStart.x, pStraightStart.y);
        ctx.lineTo(pFinish.x, pFinish.y);
        ctx.stroke();
      } else {
        // 高亮首彎與最後大彎位 (180° 旋轉後：右側為最後大彎位、左側為首彎，下方為金色最後直路！)
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(cx + halfS, cy, rx, ry, 0, -Math.PI * 0.5, Math.PI * 0.5, false);
        ctx.strokeStyle = inHomeBend ? 'rgba(56, 189, 248, 0.85)' : 'rgba(56, 189, 248, 0.25)';
        ctx.lineWidth = inHomeBend ? trackWidth * 0.64 : trackWidth * 0.30;
        ctx.stroke();

        if (inFirstBend) {
          ctx.beginPath();
          ctx.ellipse(cx - halfS, cy, rx, ry, 0, Math.PI * 0.5, Math.PI * 1.5, false);
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
          ctx.lineWidth = trackWidth * 0.64;
          ctx.stroke();
        }

        // 金色最後直路 (底部由右 → 左衝向左下方終點線！)
        ctx.beginPath();
        ctx.moveTo(cx - halfS, cy + ry);
        ctx.lineTo(cx + halfS, cy + ry);
        ctx.strokeStyle = (leadRem > 0 && leadRem <= profile.straightLen) ? 'rgba(251, 191, 36, 0.92)' : 'rgba(251, 191, 36, 0.55)';
        ctx.lineWidth = trackWidth * 0.45;
        ctx.stroke();

        // 順時針前進小箭咀 (頂部對面直路向右 ▶、底部最後直路向左 ◀)
        ctx.fillStyle = 'rgba(255,255,255,0.65)';
        ctx.font = `bold ${isNarrow ? 7 : 8}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText('▶', cx, cy - ry + 2.8);
        ctx.fillText('◀', cx, cy + ry + 2.8);
        ctx.restore();
      }

      // 3. 起步閘廂標記 (綠白線) 與 終點線 (紅白線，位於下方看台前左下方！)
      const pGate = this._sampleOvalPoint(dist, 0.5, geom, profile);
      ctx.save();
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(pGate.x - pGate.nx * (trackWidth * 0.62), pGate.y - pGate.ny * (trackWidth * 0.62));
      ctx.lineTo(pGate.x + pGate.nx * (trackWidth * 0.62), pGate.y + pGate.ny * (trackWidth * 0.62));
      ctx.stroke();

      // 終點線 (固定於下方看台前左側終點柱)
      const pFin = this._sampleOvalPoint(0, 0.5, geom, profile);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(pFin.x, pFin.y - trackWidth * 0.7);
      ctx.lineTo(pFin.x, pFin.y + trackWidth * 0.7);
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([2.5, 2.5]);
      ctx.beginPath();
      ctx.moveTo(pFin.x, pFin.y - trackWidth * 0.7);
      ctx.lineTo(pFin.x, pFin.y + trackWidth * 0.7);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // 4. 內場中央即時剩餘距離 + 賽道段落標籤 (與現場旁述完全同步！)
      const remRounded = Math.max(0, Math.round(leadRem));
      let stageLabel = '對面直路';
      let stageCol = '#94a3b8';
      if (remRounded <= 0) {
        stageLabel = '🏁 已過終點';
        stageCol = '#4ade80';
      } else if (profile.isStraight) {
        stageLabel = remRounded <= 400 ? '🔥 最後衝刺' : '⚡ 千米直路';
        stageCol = remRounded <= 400 ? '#fbbf24' : '#38bdf8';
      } else if (leadRem <= profile.straightLen) {
        stageLabel = '🔥 最後直路';
        stageCol = '#fbbf24';
      } else if (inHomeBend) {
        stageLabel = '🔄 轉最後彎';
        stageCol = '#38bdf8';
      } else if (inFirstBend) {
        stageLabel = '🔄 轉過首彎';
        stageCol = '#38bdf8';
      } else if (leadRem > profile.lapLen) {
        stageLabel = '🏇 經看台前';
        stageCol = '#cbd5e1';
      } else {
        stageLabel = '🏇 對面直路';
        stageCol = '#cbd5e1';
      }

      ctx.textAlign = 'center';
      ctx.fillStyle = remRounded <= 400 ? '#fde047' : '#f8fafc';
      ctx.font = `900 ${isNarrow ? 11.5 : 14}px ui-monospace, SFMono-Regular, monospace`;
      ctx.fillText(remRounded > 0 ? `尚餘 ${remRounded}m` : 'FINISH', cx, cy + (isNarrow ? 1 : 2));
      ctx.fillStyle = stageCol;
      ctx.font = `bold ${isNarrow ? 8.5 : 10}px sans-serif`;
      ctx.fillText(stageLabel, cx, cy + (isNarrow ? 12 : 16));

      // 5. 繪製所有賽駒即時圓點 (依優先級排序：一般 AI -> 投注馬 -> 聯機對手 -> 自己座騎置頂！)
      const drawRunners = [...engine.runners].sort((a, b) => {
        const prio = (r) => r.isPlayer ? 4 : r.humanPlayerName ? 3 : r.isBacked ? 2 : 1;
        return prio(a) - prio(b);
      });

      for (const r of drawRunners) {
        const rRem = Math.max(0, dist - r.x);
        const laneNorm = Math.max(0, Math.min(1, r.lane / Math.max(1, HKRaceEngine.NUM_LANES - 1)));
        const pt = this._sampleOvalPoint(rRem, laneNorm, geom, profile);

        const isMe = r.isPlayer;
        const isOtherHuman = Boolean(r.humanPlayerName && !isMe);
        const dotR = isMe
          ? (isNarrow ? 4.2 : 5.2)
          : (isOtherHuman || r.isBacked)
            ? (isNarrow ? 3.5 : 4.4)
            : (isNarrow ? 2.4 : 3.0);

        if (isMe) {
          // 自己座騎脈動光環
          const pulse = 2.0 + Math.sin(engine.elapsedReal * 7) * 1.1;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, dotR + pulse, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(56, 189, 248, 0.34)';
          ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(pt.x, pt.y, dotR, 0, Math.PI * 2);
        ctx.fillStyle = isMe
          ? '#38bdf8'
          : isOtherHuman
            ? '#10b981'
            : r.isBacked
              ? '#fbbf24'
              : r.horse.silk.primary;
        ctx.fill();

        if (isMe || isOtherHuman || r.isBacked) {
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = isMe ? 1.6 : 1.2;
          ctx.stroke();
        }
      }

      ctx.restore();
    }

    _drawPhotoFinishEffect(ctx, W, H) {
      ctx.save();
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.75)';
      ctx.lineWidth = 4;
      ctx.strokeRect(4, 4, W - 8, H - 8);

      ctx.fillStyle = 'rgba(220, 38, 38, 0.88)';
      this._roundRect(ctx, W / 2 - 115, 14, 230, 32, 16);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('📸 終點影相 PHOTO FINISH!', W / 2, 35);
      ctx.restore();
    }

    // 共用橫向搞怪載具繪製器 (供 2.5D 橫向直播、重播及官方終點影相共用；前端鼻尖/前輪精準對齊 x = +36！)
    _drawSideVehicleSprite(ctx, vehicle, silk, number, phase, boosting, flipTextX) {
      return drawSideVehicleSpriteStatic(ctx, vehicle, silk, number, phase, boosting, flipTextX);
    }

    _drawCountdownOverlay(ctx, W, H, engine) {
      const sec = Math.ceil(engine.countdownTimer);
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(0, 0, W, H);

      ctx.fillStyle = '#fbbf24';
      ctx.font = 'bold 72px sans-serif';
      ctx.textAlign = 'center';
      ctx.shadowColor = 'rgba(0,0,0,0.8)';
      ctx.shadowBlur = 16;
      ctx.fillText(sec > 0 ? String(sec) : '開閘！', W / 2, H / 2 - 4);

      ctx.shadowBlur = 0;
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 16px sans-serif';
      const tip = engine.mode === 'jockey'
        ? '準備就緒！開閘瞬間按下 [空白鍵] 或 [出閘] 搶佔先機！'
        : '所有參賽馬匹已入閘，賽事即將開始！';
      ctx.fillText(tip, W / 2, H / 2 + 34);
      ctx.restore();
    }

    _roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    }
  }

  // 共用精細橫向電單車／F1跑車繪製函式 (最前端鼻尖/前胎切齊 x = +36，供實戰及終點影相精確對位！)
  function drawSideVehicleSpriteStatic(ctx, vehicle, silk, number, phase, boosting, flipTextX) {
    const spin = phase * 2.4;
    if (vehicle === 'f1') {
      if (boosting) {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.85)';
        ctx.beginPath();
        ctx.moveTo(-34, -2);
        ctx.lineTo(-56 - Math.sin(phase * 8) * 6, -5);
        ctx.lineTo(-34, -8);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.moveTo(-34, -3.5);
        ctx.lineTo(-46, -5);
        ctx.lineTo(-34, -6.5);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(-31, 4, 60, 5);
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(-35, -14, 4, 18);
      ctx.fillStyle = silk.primary;
      ctx.fillRect(-37, boosting ? -19 : -17, 10, 4.5);
      ctx.fillStyle = silk.secondary;
      ctx.fillRect(-37, -14, 10, 2);
      ctx.fillStyle = silk.primary;
      ctx.beginPath();
      ctx.moveTo(-31, 5);
      ctx.lineTo(-27, -10);
      ctx.lineTo(-8, -14);
      ctx.lineTo(4, -7);
      ctx.lineTo(36, 3);
      ctx.lineTo(36, 7);
      ctx.lineTo(-31, 7);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = silk.secondary;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-24, -4);
      ctx.lineTo(28, 3);
      ctx.stroke();
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(28, 6, 8, 3);
      ctx.fillStyle = silk.cap;
      ctx.beginPath();
      ctx.arc(-4, -13, 4.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#020617';
      ctx.fillRect(-2, -14.5, 3.8, 2.2);
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-10, -11);
      ctx.quadraticCurveTo(-2, -20, 6, -8);
      ctx.stroke();
      const drawF1Wheel = (wx, wy, wr) => {
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(wx, wy, wr, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(wx, wy, wr - 2.3, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.2;
        for (let k = 0; k < 3; k++) {
          const a = spin + k * (Math.PI / 3);
          ctx.beginPath();
          ctx.moveTo(wx + Math.cos(a) * (wr - 4), wy + Math.sin(a) * (wr - 4));
          ctx.lineTo(wx - Math.cos(a) * (wr - 4), wy - Math.sin(a) * (wr - 4));
          ctx.stroke();
        }
      };
      drawF1Wheel(-21, 7, 9.2);
      drawF1Wheel(20, 7.5, 8.6);
      ctx.save();
      ctx.translate(10, 2);
      if (flipTextX) ctx.scale(-1, 1);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 8px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(number), 0, 0);
      ctx.restore();
      return;
    }

    if (boosting) {
      ctx.fillStyle = 'rgba(249, 115, 22, 0.9)';
      ctx.beginPath();
      ctx.moveTo(-29, 4);
      ctx.lineTo(-48 - Math.sin(phase * 9) * 5, 1);
      ctx.lineTo(-29, -2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.moveTo(-29, 2.5);
      ctx.lineTo(-39, 1);
      ctx.lineTo(-29, -0.5);
      ctx.closePath();
      ctx.fill();
    }
    const drawMotoWheel = (wx, wy, wr) => {
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(wx, wy, wr, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#475569';
      ctx.beginPath();
      ctx.arc(wx, wy, wr - 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1.2;
      for (let k = 0; k < 3; k++) {
        const a = spin + k * (Math.PI / 3);
        ctx.beginPath();
        ctx.moveTo(wx + Math.cos(a) * (wr - 3.5), wy + Math.sin(a) * (wr - 3.5));
        ctx.lineTo(wx - Math.cos(a) * (wr - 3.5), wy - Math.sin(a) * (wr - 3.5));
        ctx.stroke();
      }
    };
    drawMotoWheel(-18, 6.5, 9.5);
    drawMotoWheel(26.5, 6.5, 9.5);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(-3, 7);
    ctx.lineTo(-29, 1);
    ctx.stroke();
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(-10, -2, 22, 9);
    ctx.fillStyle = silk.primary;
    ctx.beginPath();
    ctx.moveTo(-24, -8);
    ctx.lineTo(-6, -12);
    ctx.lineTo(14, -16);
    ctx.lineTo(31, -4);
    ctx.lineTo(24, 5);
    ctx.lineTo(-10, 4);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = silk.secondary;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-16, -7);
    ctx.lineTo(24, -6);
    ctx.stroke();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.beginPath();
    ctx.moveTo(13, -16);
    ctx.lineTo(25, -18);
    ctx.lineTo(29, -8);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#fef08a';
    ctx.beginPath();
    ctx.arc(30, -5, 2.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.moveTo(-8, -6);
    ctx.lineTo(2, 3);
    ctx.lineTo(-4, 5);
    ctx.lineTo(-13, -4);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = silk.primary;
    ctx.beginPath();
    ctx.ellipse(2, -16, 10, 5.2, -0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = silk.secondary;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-4, -15);
    ctx.lineTo(8, -18);
    ctx.stroke();
    ctx.fillStyle = silk.cap;
    ctx.beginPath();
    ctx.arc(13, -21, 5.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#020617';
    ctx.beginPath();
    ctx.arc(15.5, -21, 3.2, -0.7, 0.7);
    ctx.fill();
    ctx.save();
    ctx.translate(4, -5);
    if (flipTextX) ctx.scale(-1, 1);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 8.5px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(number), 0, 0);
    ctx.restore();
  }

  // ============================================================
  // 官方終點影相照片渲染器 (Official HKJC Photo Finish Strip)
  // 精準依完賽馬位差繪製鼻尖位置、紅色官方終點鏡線、測距刻度與絲質綵衣
  // ============================================================
  function renderPhotoFinish(canvas, race, results, options = {}) {
    if (!canvas || !race || !results || results.length === 0) return;
    const zoom = options.zoom || 1; // 1 = 全景, 2 = 鼻位大特寫
    const highContrast = Boolean(options.highContrast);

    const parent = canvas.parentElement;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.max(320, (parent ? parent.clientWidth : 760));
    const H = 250;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.height = `${H}px`;

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const venue = race.venue;
    const isDirt = venue.surface === 'dirt';

    // 1. 跑道底色 (高速狹縫攝影機略帶垂直動態拉絲質感)
    const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    if (highContrast) {
      bgGrad.addColorStop(0, '#1e293b');
      bgGrad.addColorStop(0.24, '#27362e');
      bgGrad.addColorStop(1, '#18241d');
    } else if (isDirt) {
      bgGrad.addColorStop(0, '#1a2f26');
      bgGrad.addColorStop(0.24, '#a87946');
      bgGrad.addColorStop(1, '#8c6034');
    } else if (venue.isNight) {
      bgGrad.addColorStop(0, '#0b1829');
      bgGrad.addColorStop(0.24, '#134d2c');
      bgGrad.addColorStop(1, '#0d3b21');
    } else {
      bgGrad.addColorStop(0, '#123e2e');
      bgGrad.addColorStop(0.24, '#1f6f3e');
      bgGrad.addColorStop(1, '#17542f');
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // 頂部馬會終點鏡板條帶 (經典紅白條紋內欄鏡)
    ctx.fillStyle = '#07141e';
    ctx.fillRect(0, 0, W, 38);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(0, 38, W, 6);
    ctx.fillStyle = '#dc2626';
    for (let x = 0; x < W; x += 36) {
      ctx.fillRect(x, 38, 18, 6);
    }

    // 狹縫高速攝影背景細密掃描線 (增加真實終點影相菲林感)
    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    for (let x = 0; x < W; x += 6) {
      ctx.fillRect(x, 44, 1, H - 44);
    }

    // 跑道水平輔助參考線
    const trackTop = 52;
    const trackBottom = H - 28;
    const trackH = trackBottom - trackTop;

    // 2. 決定顯示哪些前段衝線馬匹 (最多 5 匹) 及每馬位像素比例
    const maxShow = Math.min(5, results.length);
    const shown = results.slice(0, maxShow);
    const secondGap = shown[1] ? shown[1].lengthsBehind : 1.0;

    // 依差距自動調整基礎比例，放大模式額外 x1.9 檢視鼻位！(香港真實終點影相：由右向左衝過左側紅線！)
    const basePxPerLength = secondGap < 0.35 ? 165 : secondGap < 1.0 ? 115 : 78;
    const pxPerLength = basePxPerLength * (zoom === 2 ? 1.85 : 1.0);
    const finishLineX = Math.round(W * 0.22);
    const horseScale = zoom === 2 ? 1.25 : 1.04;

    // 依畫面由上而下錯開各駒跑道位置，讓每匹馬的馬頭與鼻尖清楚無遮擋
    const laneSlots = [0.24, 0.56, 0.38, 0.74, 0.88];

    // 3. 繪製官方底部距離尺規刻度 (終點線在左，落後馬位向右延伸)
    ctx.fillStyle = 'rgba(7, 17, 26, 0.85)';
    ctx.fillRect(0, H - 26, W, 26);
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = 1;
    for (let len = 0; len <= 8; len += 0.25) {
      const tx = finishLineX + len * pxPerLength;
      if (tx > W - 12) break;
      const isMajor = Math.abs(len - Math.round(len)) < 0.01;
      ctx.beginPath();
      ctx.moveTo(tx, H - 26);
      ctx.lineTo(tx, H - (isMajor ? 14 : 20));
      ctx.stroke();
      if (isMajor) {
        ctx.fillStyle = len === 0 ? '#ef4444' : '#94a3b8';
        ctx.font = 'bold 10px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(len === 0 ? 'FINISH' : `-${len}L`, tx, H - 5);
      }
    }

    // 4. 繪製每一匹衝線馬匹 (馬鼻朝左精準對齊 finishLineX + lengthsBehind * pxPerLength!)
    const drawOrder = shown
      .map((entry, i) => ({ entry, slot: laneSlots[i % laneSlots.length], rankIdx: i }))
      .sort((a, b) => a.slot - b.slot);

    for (const item of drawOrder) {
      const { entry, slot } = item;
      const noseX = finishLineX + entry.lengthsBehind * pxPerLength;
      if (noseX > W + 60) continue; // 太遠超出鏡頭外
      const cy = trackTop + slot * trackH;
      const h = entry.horse;
      const coat = h.coat;
      const silk = h.silk;

      // 水平翻轉朝左後，馬鼻尖端 (-36 * horseScale) 精確落在 noseX 上！
      const bodyCenterX = noseX + 36 * horseScale;

      ctx.save();
      ctx.translate(bodyCenterX, cy);
      ctx.scale(-horseScale, horseScale);

      // 地面陰影
      const isEntryVeh = entry.vehicle === 'moto' || entry.vehicle === 'f1';
      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      ctx.beginPath();
      ctx.ellipse(-2, 16, isEntryVeh && entry.vehicle === 'f1' ? 35 : 26, 5.5, 0, 0, Math.PI * 2);
      ctx.fill();

      if (isEntryVeh) {
        drawSideVehicleSpriteStatic(ctx, entry.vehicle, silk, h.number, entry.rank * 1.1, entry.rank === 1, true);
      } else {
      // 衝線伸展四肢 (定格於全力奔騰姿態)
      const stride = entry.rank * 0.7;
      const drawLeg = (ox, oy, a1, a2, col) => {
        ctx.strokeStyle = col;
        ctx.lineWidth = 3.6;
        ctx.lineCap = 'round';
        const kx = ox + Math.sin(a1) * 11;
        const ky = oy + Math.cos(a1) * 11;
        const hx = kx + Math.sin(a2) * 10;
        const hy = ky + Math.cos(a2) * 10;
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.lineTo(kx, ky);
        ctx.lineTo(hx, hy);
        ctx.stroke();
      };
      drawLeg(-14, 2, -0.55 + Math.sin(stride) * 0.2, -0.75, coat.mane);
      drawLeg(14, 2, 0.72 + Math.cos(stride) * 0.15, 0.48, coat.mane);

      // 飄揚馬尾
      ctx.strokeStyle = coat.mane;
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-21, -5);
      ctx.quadraticCurveTo(-34, -8, -40, 0);
      ctx.stroke();

      // 馬身
      ctx.fillStyle = coat.body;
      ctx.beginPath();
      ctx.ellipse(0, -3, 22, 10.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = coat.highlight;
      ctx.beginPath();
      ctx.ellipse(-2, -6, 15, 4.5, -0.05, 0, Math.PI * 2);
      ctx.fill();

      // 衝線前伸馬頸與馬頭 (鼻尖精準在 x = +36)
      ctx.fillStyle = coat.body;
      ctx.beginPath();
      ctx.moveTo(13, -7);
      ctx.lineTo(25, -19);
      ctx.lineTo(31, -15);
      ctx.lineTo(20, 2);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = coat.mane;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(13, -9);
      ctx.lineTo(24, -20);
      ctx.stroke();

      ctx.fillStyle = coat.body;
      ctx.beginPath();
      ctx.moveTo(23, -20);
      ctx.lineTo(36, -14); // 鼻尖精準座標 (36, -14)
      ctx.lineTo(34, -9);
      ctx.lineTo(24, -12);
      ctx.closePath();
      ctx.fill();

      // 頭絡白色標記讓鼻尖在影相中一目了然
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(31, -16);
      ctx.lineTo(30, -10);
      ctx.stroke();

      // 近側腿
      drawLeg(-12, 3, -0.42, -0.68, coat.body);
      drawLeg(15, 3, 0.82, 0.55, coat.body);

      // 鞍布號碼 (局部正向繪製不鏡像)
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-10, -11, 16, 11);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.strokeRect(-10, -11, 16, 11);
      ctx.save();
      ctx.translate(-2, -2.5);
      ctx.scale(-1, 1);
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 9px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(h.number), 0, 0);
      ctx.restore();

      // 騎師俯身推騎衝線姿態
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.moveTo(-4, -11);
      ctx.lineTo(4, -11);
      ctx.lineTo(1, -5);
      ctx.lineTo(-6, -7);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = silk.primary;
      ctx.beginPath();
      ctx.ellipse(3, -17, 9.5, 5.2, -0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = silk.secondary;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(-2, -15);
      ctx.lineTo(8, -19);
      ctx.stroke();
      ctx.fillStyle = '#fde68a';
      ctx.beginPath();
      ctx.arc(13, -21, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = silk.cap;
      ctx.beginPath();
      ctx.arc(12.5, -22.5, 4.3, Math.PI, 0);
      ctx.fill();
      } // end horse vs vehicle photo finish
      ctx.restore();

      // 5. 為前 3 名畫出鼻尖判定細線與官方標註
      if (entry.rank <= 3) {
        ctx.save();
        if (entry.rank > 1) {
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.72)';
          ctx.setLineDash([4, 3]);
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(noseX, 44);
          ctx.lineTo(noseX, H - 26);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // 名次與馬名標籤 (放在終點線右側或馬匹上方空白處)
        const vTag = entry.vehicle === 'f1' ? '🏎️F1跑車 ' : entry.vehicle === 'moto' ? '🏍️電單車 ' : '';
        const tagText = entry.rank === 1
          ? `1st ${vTag}#${h.number} ${h.name} (冠軍)`
          : `${entry.rank === 2 ? '2nd' : '3rd'} ${vTag}#${h.number} ${h.name} (${entry.marginStr})`;
        ctx.font = 'bold 11px sans-serif';
        const tw = ctx.measureText(tagText).width + 12;
        const tagX = entry.rank === 1
          ? (finishLineX - tw - 8 >= 6 ? finishLineX - tw - 8 : Math.min(W - tw - 6, finishLineX + 8))
          : Math.min(W - tw - 6, Math.max(finishLineX + 8, noseX + 8));
        const tagY = Math.max(48, cy - 26);

        ctx.fillStyle = entry.rank === 1 ? 'rgba(220, 38, 38, 0.92)' : 'rgba(15, 23, 42, 0.88)';
        ctx.fillRect(tagX, tagY, tw, 19);
        ctx.strokeStyle = entry.rank === 1 ? '#fde68a' : '#fbbf24';
        ctx.lineWidth = 1;
        ctx.strokeRect(tagX, tagY, tw, 19);
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'left';
        ctx.fillText(tagText, tagX + 6, tagY + 13.5);
        ctx.restore();
      }
    }

    // 6. 最上層：官方鮮紅色垂直終點鏡線 (貫穿冠軍馬鼻尖！)
    ctx.save();
    ctx.strokeStyle = '#ff1e2d';
    ctx.lineWidth = 2.2;
    ctx.shadowColor = 'rgba(255, 30, 45, 0.85)';
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.moveTo(finishLineX, 38);
    ctx.lineTo(finishLineX, H - 26);
    ctx.stroke();
    ctx.restore();

    // 7. 頂部官方攝影印記資訊列 (手機窄屏精簡文字防止重疊)
    const isNarrowPf = W < 520;
    ctx.fillStyle = '#fbbf24';
    ctx.font = `bold ${isNarrowPf ? 9.5 : 11.5}px monospace`;
    ctx.textAlign = 'left';
    ctx.fillText(
      isNarrowPf
        ? `PHOTO FINISH | R${race.raceNumber} ${race.distance}M | ${results[0].timeStr}`
        : `HKJC OFFICIAL PHOTO FINISH  |  ${race.venue.shortName} R${race.raceNumber} ${race.distance}M  |  WIN TIME ${results[0].timeStr}`,
      10,
      23
    );
    ctx.fillStyle = '#f87171';
    ctx.font = `bold ${isNarrowPf ? 9.5 : 11}px monospace`;
    ctx.textAlign = 'right';
    const marginInfo = results[1] ? `距離：${results[1].marginStr}` : '';
    ctx.fillText(`${zoom === 2 ? '[2x] ' : ''}${marginInfo}`, W - 10, 23);
    ctx.textAlign = 'left';
  }

  return { RaceRenderer, renderPhotoFinish };
})();
