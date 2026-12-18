/*
 * Sky Overhead orbit and sky maths, a line-for-line port of Sgp4.java and Astro.java.
 * SGP4/SDP4 after Vallado et al., "Revisiting Spacetrack Report #3" (AIAA 2006-6753), WGS-72 constants.
 * Works in a page, a web worker and Node (everything hangs off globalThis.Orbit).
 */
(function (root) {
  'use strict';
  const {sin, cos, sqrt, pow, abs, atan2, asin, acos, hypot, max, min, PI} = Math;
  const TWO_PI = 2 * PI, R = 6378.135, MU = 398600.8, XKE = 60.0 / sqrt(R * R * R / MU);
  const J2 = 0.001082616, J3 = -0.00000253881, J4 = -0.00000165597, J3OJ2 = J3 / J2;
  const X2O3 = 2.0 / 3.0, RPTIM = 4.37526908801129966e-3;
  const ZNS = 1.19459e-5, ZES = 0.01675, ZNL = 1.5835218e-4, ZEL = 0.05490;
  const rad = d => d * PI / 180, deg = r => r * 180 / PI;

  /** Greenwich mean sidereal time, radians (IAU 1982). */
  function gmst(jd) {
    const t = (jd - 2451545.0) / 36525.0;
    let s = -6.2e-6 * t * t * t + 0.093104 * t * t + (876600.0 * 3600 + 8640184.812866) * t + 67310.54841;
    s = (s * PI / 180 / 240) % TWO_PI;
    return s < 0 ? s + TWO_PI : s;
  }
  function xlcof(s, c) { const den = abs(c + 1) > 1.5e-12 ? 1 + c : 1.5e-12; return -0.25 * J3OJ2 * s * (3 + 5 * c) / den }

  /** Angles in degrees, mean motion in revolutions per day. Output of propagate: TEME km and km/s. */
  class Sgp4 {
    constructor(jdEpoch, revPerDay, ecc, incDeg, raanDeg, argpDeg, maDeg, bstar) {
      const o = this;
      o.jdEpoch = jdEpoch; o.ecco = ecc; o.inclo = rad(incDeg); o.nodeo = rad(raanDeg); o.argpo = rad(argpDeg); o.mo = rad(maDeg); o.bstar = bstar;
      o.irez = 0; o.d2 = o.d3 = o.d4 = o.t3cof = o.t4cof = o.t5cof = 0;
      const noK = revPerDay * TWO_PI / 1440.0, ecco = o.ecco, inclo = o.inclo;
      const eccsq = ecco * ecco, omeosq = 1 - eccsq, rteosq = sqrt(omeosq);
      const cosio = cos(inclo), cosio2 = cosio * cosio, sinio = sin(inclo);
      const ak = pow(XKE / noK, X2O3), dd = 0.75 * J2 * (3 * cosio2 - 1) / (rteosq * omeosq);
      let del = dd / (ak * ak);
      const adel = ak * (1 - del * del - del * (1.0 / 3.0 + 134 * del * del / 81));
      del = dd / (adel * adel);
      const no = o.no = noK / (1 + del);
      const ao = pow(XKE / no, X2O3), po = ao * omeosq, con42 = 1 - 5 * cosio2;
      o.con41 = -con42 - cosio2 - cosio2;
      const posq = po * po, rp = ao * (1 - ecco);
      o.gsto = gmst(jdEpoch);
      o.isimp = rp < 220 / R + 1;
      let sfour = 78 / R + 1, qzms24 = pow(42 / R, 4);
      const perige = (rp - 1) * R;
      if (perige < 156) { sfour = perige < 98 ? 20 : perige - 78; qzms24 = pow((120 - sfour) / R, 4); sfour = sfour / R + 1 }
      const pinvsq = 1 / posq, tsi = 1 / (ao - sfour);
      const eta = o.eta = ao * ecco * tsi;
      const etasq = eta * eta, eeta = ecco * eta, psisq = abs(1 - etasq);
      const coef = qzms24 * pow(tsi, 4), coef1 = coef / pow(psisq, 3.5);
      const cc2 = coef1 * no * (ao * (1 + 1.5 * etasq + eeta * (4 + etasq)) + 0.375 * J2 * tsi / psisq * o.con41 * (8 + 3 * etasq * (8 + etasq)));
      const cc1 = o.cc1 = o.bstar * cc2;
      const cc3 = ecco > 1e-4 ? -2 * coef * tsi * J3OJ2 * no * sinio / ecco : 0;
      o.x1mth2 = 1 - cosio2;
      o.cc4 = 2 * no * coef1 * ao * omeosq * (eta * (2 + 0.5 * etasq) + ecco * (0.5 + 2 * etasq)
        - J2 * tsi / (ao * psisq) * (-3 * o.con41 * (1 - 2 * eeta + etasq * (1.5 - 0.5 * eeta))
        + 0.75 * o.x1mth2 * (2 * etasq - eeta * (1 + etasq)) * cos(2 * o.argpo)));
      o.cc5 = 2 * coef1 * ao * omeosq * (1 + 2.75 * (etasq + eeta) + eeta * etasq);
      const cosio4 = cosio2 * cosio2, t1 = 1.5 * J2 * pinvsq * no, t2 = 0.5 * t1 * J2 * pinvsq, t3 = -0.46875 * J4 * pinvsq * pinvsq * no;
      o.mdot = no + 0.5 * t1 * rteosq * o.con41 + 0.0625 * t2 * rteosq * (13 - 78 * cosio2 + 137 * cosio4);
      o.argpdot = -0.5 * t1 * con42 + 0.0625 * t2 * (7 - 114 * cosio2 + 395 * cosio4) + t3 * (3 - 36 * cosio2 + 49 * cosio4);
      const xhdot1 = -t1 * cosio;
      o.nodedot = xhdot1 + (0.5 * t2 * (4 - 19 * cosio2) + 2 * t3 * (3 - 7 * cosio2)) * cosio;
      o.omgcof = o.bstar * cc3 * cos(o.argpo);
      o.xmcof = ecco > 1e-4 ? -X2O3 * coef * o.bstar / eeta : 0;
      o.nodecf = 3.5 * omeosq * xhdot1 * cc1;
      o.t2cof = 1.5 * cc1;
      o.xlcof = xlcof(sinio, cosio);
      o.aycof = -0.5 * J3OJ2 * sinio;
      o.delmo = pow(1 + eta * cos(o.mo), 3);
      o.sinmao = sin(o.mo);
      o.x7thm1 = 7 * cosio2 - 1;
      o.deep = TWO_PI / no >= 225;
      if (o.deep) { o.isimp = true; o.initDeep(eccsq) }
      if (!o.isimp) {
        const cc1sq = cc1 * cc1;
        o.d2 = 4 * ao * tsi * cc1sq;
        const t = o.d2 * tsi * cc1 / 3;
        o.d3 = (17 * ao + sfour) * t;
        o.d4 = 0.5 * t * ao * tsi * (221 * ao + 31 * sfour) * cc1;
        o.t3cof = o.d2 + 2 * cc1sq;
        o.t4cof = 0.25 * (3 * o.d3 + cc1 * (12 * o.d2 + 10 * cc1sq));
        o.t5cof = 0.2 * (3 * o.d4 + 12 * cc1 * o.d3 + 6 * o.d2 * o.d2 + 15 * cc1sq * (2 * o.d2 + cc1sq));
      }
    }

    initDeep(emsq) {
      const o = this, em = o.ecco, snodm = sin(o.nodeo), cnodm = cos(o.nodeo), sinomm = sin(o.argpo), cosomm = cos(o.argpo);
      const sinim = sin(o.inclo), cosim = cos(o.inclo), betasq = 1 - emsq, rtemsq = sqrt(betasq);
      const day = o.jdEpoch - 2433281.5 + 18261.5;
      const xnodce = (4.5236020 - 9.2422029e-4 * day) % TWO_PI, stem = sin(xnodce), ctem = cos(xnodce);
      const zcosil = 0.91375164 - 0.03568096 * ctem, zsinil = sqrt(1 - zcosil * zcosil);
      const zsinhl = 0.089683511 * stem / zsinil, zcoshl = sqrt(1 - zsinhl * zsinhl);
      const gam = 5.8351514 + 0.0019443680 * day;
      let zx = atan2(0.39785416 * stem / zsinil, zcoshl * ctem + 0.91744867 * zsinhl * stem);
      zx = gam + zx - xnodce;
      let zcosg = 0.1945905, zsing = -0.98088458, zcosi = 0.91744867, zsini = 0.39785416;
      let zcosh = cnodm, zsinh = snodm, cc = 2.9864797e-6;
      const xnoi = 1 / o.no;
      const s = [new Float64Array(8), new Float64Array(8)], z = [new Float64Array(34), new Float64Array(34)];   // 0 = Sun, 1 = Moon
      for (let k = 0; k < 2; k++) {
        const a1 = zcosg * zcosh + zsing * zcosi * zsinh, a3 = -zsing * zcosh + zcosg * zcosi * zsinh;
        const a7 = -zcosg * zsinh + zsing * zcosi * zcosh, a8 = zsing * zsini;
        const a9 = zsing * zsinh + zcosg * zcosi * zcosh, a10 = zcosg * zsini;
        const a2 = cosim * a7 + sinim * a8, a4 = cosim * a9 + sinim * a10;
        const a5 = -sinim * a7 + cosim * a8, a6 = -sinim * a9 + cosim * a10;
        const x1 = a1 * cosomm + a2 * sinomm, x2 = a3 * cosomm + a4 * sinomm;
        const x3 = -a1 * sinomm + a2 * cosomm, x4 = -a3 * sinomm + a4 * cosomm;
        const x5 = a5 * sinomm, x6 = a6 * sinomm, x7 = a5 * cosomm, x8 = a6 * cosomm;
        const q = z[k];
        q[31] = 12 * x1 * x1 - 3 * x3 * x3; q[32] = 24 * x1 * x2 - 6 * x3 * x4; q[33] = 12 * x2 * x2 - 3 * x4 * x4;
        q[1] = 3 * (a1 * a1 + a2 * a2) + q[31] * emsq;
        q[2] = 6 * (a1 * a3 + a2 * a4) + q[32] * emsq;
        q[3] = 3 * (a3 * a3 + a4 * a4) + q[33] * emsq;
        q[11] = -6 * a1 * a5 + emsq * (-24 * x1 * x7 - 6 * x3 * x5);
        q[12] = -6 * (a1 * a6 + a3 * a5) + emsq * (-24 * (x2 * x7 + x1 * x8) - 6 * (x3 * x6 + x4 * x5));
        q[13] = -6 * a3 * a6 + emsq * (-24 * x2 * x8 - 6 * x4 * x6);
        q[21] = 6 * a2 * a5 + emsq * (24 * x1 * x5 - 6 * x3 * x7);
        q[22] = 6 * (a4 * a5 + a2 * a6) + emsq * (24 * (x2 * x5 + x1 * x6) - 6 * (x4 * x7 + x3 * x8));
        q[23] = 6 * a4 * a6 + emsq * (24 * x2 * x6 - 6 * x4 * x8);
        q[1] += q[1] + betasq * q[31]; q[2] += q[2] + betasq * q[32]; q[3] += q[3] + betasq * q[33];
        const p = s[k];
        p[3] = cc * xnoi; p[2] = -0.5 * p[3] / rtemsq; p[4] = p[3] * rtemsq; p[1] = -15 * em * p[4];
        p[5] = x1 * x3 + x2 * x4; p[6] = x2 * x3 + x1 * x4; p[7] = x2 * x4 - x1 * x3;
        zcosg = cos(zx); zsing = sin(zx); zcosi = zcosil; zsini = zsinil;
        zcosh = zcoshl * cnodm + zsinhl * snodm; zsinh = snodm * zcoshl - cnodm * zsinhl; cc = 4.7968065e-7;
      }
      o.zmol = (4.7199672 + 0.22997150 * day - gam) % TWO_PI;
      o.zmos = (6.2565837 + 0.017201977 * day) % TWO_PI;
      const S = s[0], M = s[1], zs = z[0], zm = z[1], f = -21 - 9 * emsq;
      o.se2 = 2 * S[1] * S[6]; o.se3 = 2 * S[1] * S[7]; o.si2 = 2 * S[2] * zs[12]; o.si3 = 2 * S[2] * (zs[13] - zs[11]);
      o.sl2 = -2 * S[3] * zs[2]; o.sl3 = -2 * S[3] * (zs[3] - zs[1]); o.sl4 = -2 * S[3] * f * ZES;
      o.sgh2 = 2 * S[4] * zs[32]; o.sgh3 = 2 * S[4] * (zs[33] - zs[31]); o.sgh4 = -18 * S[4] * ZES;
      o.sh2 = -2 * S[2] * zs[22]; o.sh3 = -2 * S[2] * (zs[23] - zs[21]);
      o.ee2 = 2 * M[1] * M[6]; o.e3 = 2 * M[1] * M[7]; o.xi2 = 2 * M[2] * zm[12]; o.xi3 = 2 * M[2] * (zm[13] - zm[11]);
      o.xl2 = -2 * M[3] * zm[2]; o.xl3 = -2 * M[3] * (zm[3] - zm[1]); o.xl4 = -2 * M[3] * f * ZEL;
      o.xgh2 = 2 * M[4] * zm[32]; o.xgh3 = 2 * M[4] * (zm[33] - zm[31]); o.xgh4 = -18 * M[4] * ZEL;
      o.xh2 = -2 * M[2] * zm[22]; o.xh3 = -2 * M[2] * (zm[23] - zm[21]);

      // secular rates
      const flat = o.inclo < 5.2359877e-2 || o.inclo > PI - 5.2359877e-2;
      let shs = flat ? 0 : -ZNS * S[2] * (zs[21] + zs[23]);
      if (sinim != 0) shs /= sinim;
      const sgs = S[4] * ZNS * (zs[31] + zs[33] - 6) - cosim * shs;
      o.dedt = S[1] * ZNS * S[5] + M[1] * ZNL * M[5];
      o.didt = S[2] * ZNS * (zs[11] + zs[13]) + M[2] * ZNL * (zm[11] + zm[13]);
      o.dmdt = -ZNS * S[3] * (zs[1] + zs[3] - 14 - 6 * emsq) - ZNL * M[3] * (zm[1] + zm[3] - 14 - 6 * emsq);
      const shll = flat ? 0 : -ZNL * M[2] * (zm[21] + zm[23]);
      o.domdt = sgs + M[4] * ZNL * (zm[31] + zm[33] - 6);
      o.dnodt = shs;
      if (sinim != 0) { o.domdt -= cosim / sinim * shll; o.dnodt += shll / sinim }

      // resonance
      const nm = o.no, theta = o.gsto % TWO_PI;
      if (nm < 0.0052359877 && nm > 0.0034906585) o.irez = 1;
      if (nm >= 8.26e-3 && nm <= 9.24e-3 && em >= 0.5) o.irez = 2;
      const aonv = pow(nm / XKE, X2O3), cosisq = cosim * cosim, sini2 = sinim * sinim;
      if (o.irez == 2) {
        const eoc = em * emsq, g201 = -0.306 - (em - 0.64) * 0.440;
        let g211, g310, g322, g410, g422, g520, g533, g521, g532;
        if (em <= 0.65) {
          g211 = 3.616 - 13.2470 * em + 16.2900 * emsq;
          g310 = -19.302 + 117.3900 * em - 228.4190 * emsq + 156.5910 * eoc;
          g322 = -18.9068 + 109.7927 * em - 214.6334 * emsq + 146.5816 * eoc;
          g410 = -41.122 + 242.6940 * em - 471.0940 * emsq + 313.9530 * eoc;
          g422 = -146.407 + 841.8800 * em - 1629.014 * emsq + 1083.4350 * eoc;
          g520 = -532.114 + 3017.977 * em - 5740.032 * emsq + 3708.2760 * eoc;
        } else {
          g211 = -72.099 + 331.819 * em - 508.738 * emsq + 266.724 * eoc;
          g310 = -346.844 + 1582.851 * em - 2415.925 * emsq + 1246.113 * eoc;
          g322 = -342.585 + 1554.908 * em - 2366.899 * emsq + 1215.972 * eoc;
          g410 = -1052.797 + 4758.686 * em - 7193.992 * emsq + 3651.957 * eoc;
          g422 = -3581.690 + 16178.110 * em - 24462.770 * emsq + 12422.520 * eoc;
          g520 = em > 0.715 ? -5149.66 + 29936.92 * em - 54087.36 * emsq + 31324.56 * eoc : 1464.74 - 4664.75 * em + 3763.64 * emsq;
        }
        if (em < 0.7) {
          g533 = -919.22770 + 4988.6100 * em - 9064.7700 * emsq + 5542.21 * eoc;
          g521 = -822.71072 + 4568.6173 * em - 8491.4146 * emsq + 5337.524 * eoc;
          g532 = -853.66600 + 4690.2500 * em - 8624.7700 * emsq + 5341.4 * eoc;
        } else {
          g533 = -37995.780 + 161616.52 * em - 229838.20 * emsq + 109377.94 * eoc;
          g521 = -51752.104 + 218913.95 * em - 309468.16 * emsq + 146349.42 * eoc;
          g532 = -40023.880 + 170470.89 * em - 242699.48 * emsq + 115605.82 * eoc;
        }
        const f220 = 0.75 * (1 + 2 * cosim + cosisq), f221 = 1.5 * sini2;
        const f321 = 1.875 * sinim * (1 - 2 * cosim - 3 * cosisq), f322 = -1.875 * sinim * (1 + 2 * cosim - 3 * cosisq);
        const f441 = 35 * sini2 * f220, f442 = 39.3750 * sini2 * sini2;
        const f522 = 9.84375 * sinim * (sini2 * (1 - 2 * cosim - 5 * cosisq) + 0.33333333 * (-2 + 4 * cosim + 6 * cosisq));
        const f523 = sinim * (4.92187512 * sini2 * (-2 - 4 * cosim + 10 * cosisq) + 6.56250012 * (1 + 2 * cosim - 3 * cosisq));
        const f542 = 29.53125 * sinim * (2 - 8 * cosim + cosisq * (-12 + 8 * cosim + 10 * cosisq));
        const f543 = 29.53125 * sinim * (-2 - 8 * cosim + cosisq * (12 + 8 * cosim - 10 * cosisq));
        let t1 = 3 * nm * nm * aonv * aonv, t = t1 * 1.7891679e-6;
        o.d2201 = t * f220 * g201; o.d2211 = t * f221 * g211;
        t1 *= aonv; t = t1 * 3.7393792e-7;
        o.d3210 = t * f321 * g310; o.d3222 = t * f322 * g322;
        t1 *= aonv; t = 2 * t1 * 7.3636953e-9;
        o.d4410 = t * f441 * g410; o.d4422 = t * f442 * g422;
        t1 *= aonv; t = t1 * 1.1428639e-7;
        o.d5220 = t * f522 * g520; o.d5232 = t * f523 * g532;
        t = 2 * t1 * 2.1765803e-9;
        o.d5421 = t * f542 * g521; o.d5433 = t * f543 * g533;
        o.xlamo = (o.mo + o.nodeo + o.nodeo - theta - theta) % TWO_PI;
        o.xfact = o.mdot + o.dmdt + 2 * (o.nodedot + o.dnodt - RPTIM) - o.no;
      } else if (o.irez == 1) {
        const g200 = 1 + emsq * (-2.5 + 0.8125 * emsq), g310 = 1 + 2 * emsq, g300 = 1 + emsq * (-6 + 6.60937 * emsq);
        const f220 = 0.75 * (1 + cosim) * (1 + cosim);
        const f311 = 0.9375 * sini2 * (1 + 3 * cosim) - 0.75 * (1 + cosim), f330 = 1.875 * pow(1 + cosim, 3);
        const d = 3 * nm * nm * aonv * aonv;
        o.del2 = 2 * d * f220 * g200 * 1.7891679e-6;
        o.del3 = 3 * d * f330 * g300 * 2.2123015e-7 * aonv;
        o.del1 = d * f311 * g310 * 2.1460748e-6 * aonv;
        o.xlamo = (o.mo + o.nodeo + o.argpo - theta) % TWO_PI;
        o.xfact = o.mdot + o.argpdot + o.nodedot - RPTIM + o.dmdt + o.domdt + o.dnodt - o.no;
      }
    }

    /** Fills out[0..5] with TEME position and velocity. Returns false if the orbit has decayed or is unusable. */
    propagate(jd, out) { return this.at((jd - this.jdEpoch) * 1440.0, out) }

    at(t, out) {
      const o = this;
      const xmdf = o.mo + o.mdot * t, argpdf = o.argpo + o.argpdot * t, nodedf = o.nodeo + o.nodedot * t;
      let argpm = argpdf, mm = xmdf;
      const t2 = t * t;
      let nodem = nodedf + o.nodecf * t2, tempa = 1 - o.cc1 * t, tempe = o.bstar * o.cc4 * t, templ = o.t2cof * t2;
      if (!o.isimp) {
        const delm = o.xmcof * (pow(1 + o.eta * cos(xmdf), 3) - o.delmo), temp = o.omgcof * t + delm;
        mm = xmdf + temp; argpm = argpdf - temp;
        const t3 = t2 * t, t4 = t3 * t;
        tempa = tempa - o.d2 * t2 - o.d3 * t3 - o.d4 * t4;
        tempe += o.bstar * o.cc5 * (sin(mm) - o.sinmao);
        templ += o.t3cof * t3 + t4 * (o.t4cof + t * o.t5cof);
      }
      let nm = o.no, em = o.ecco, inclm = o.inclo;
      if (o.deep) {
        const theta = (o.gsto + t * RPTIM) % TWO_PI;
        em += o.dedt * t; inclm += o.didt * t; argpm += o.domdt * t; nodem += o.dnodt * t; mm += o.dmdt * t;
        if (o.irez != 0) {
          let atime = 0, xli = o.xlamo, xni = o.no, xndt, xldot, xnddt;
          const delt = t > 0 ? 720 : -720;
          while (true) {
            xldot = xni + o.xfact;
            if (o.irez == 1) {
              const a = xli - 0.13130908, b = 2 * (xli - 2.8843198), c = 3 * (xli - 0.37448087);
              xndt = o.del1 * sin(a) + o.del2 * sin(b) + o.del3 * sin(c);
              xnddt = (o.del1 * cos(a) + 2 * o.del2 * cos(b) + 3 * o.del3 * cos(c)) * xldot;
            } else {
              const w = o.argpo + o.argpdot * atime, o2 = w + w, l2 = xli + xli;
              const g22 = 5.7686396, g32 = 0.95240898, g44 = 1.8014998, g52 = 1.0508330, g54 = 4.4108898;
              xndt = o.d2201 * sin(o2 + xli - g22) + o.d2211 * sin(xli - g22) + o.d3210 * sin(w + xli - g32)
                + o.d3222 * sin(-w + xli - g32) + o.d4410 * sin(o2 + l2 - g44) + o.d4422 * sin(l2 - g44)
                + o.d5220 * sin(w + xli - g52) + o.d5232 * sin(-w + xli - g52)
                + o.d5421 * sin(w + l2 - g54) + o.d5433 * sin(-w + l2 - g54);
              xnddt = (o.d2201 * cos(o2 + xli - g22) + o.d2211 * cos(xli - g22) + o.d3210 * cos(w + xli - g32)
                + o.d3222 * cos(-w + xli - g32) + o.d5220 * cos(w + xli - g52) + o.d5232 * cos(-w + xli - g52)
                + 2 * (o.d4410 * cos(o2 + l2 - g44) + o.d4422 * cos(l2 - g44)
                + o.d5421 * cos(w + l2 - g54) + o.d5433 * cos(-w + l2 - g54))) * xldot;
            }
            if (abs(t - atime) < 720) break;
            xli += xldot * delt + xndt * 259200;
            xni += xndt * delt + xnddt * 259200;
            atime += delt;
          }
          const ft = t - atime;
          nm = xni + xndt * ft + xnddt * ft * ft * 0.5;
          const xl = xli + xldot * ft + xndt * ft * ft * 0.5;
          mm = o.irez == 1 ? xl - nodem - argpm + theta : xl - 2 * nodem + 2 * theta;
        }
      }
      if (!(nm > 0)) return false;
      const am = pow(XKE / nm, X2O3) * tempa * tempa;
      nm = XKE / pow(am, 1.5);
      em -= tempe;
      if (!(em < 1 && em >= -0.001)) return false;
      if (em < 1e-6) em = 1e-6;
      mm += o.no * templ;
      let xlm = mm + argpm + nodem;
      nodem %= TWO_PI; argpm %= TWO_PI; xlm %= TWO_PI;
      mm = (xlm - argpm - nodem) % TWO_PI;

      let ep = em, xincp = inclm, argpp = argpm, nodep = nodem, mp = mm;
      let sinip = sin(xincp), cosip = cos(xincp), ay = o.aycof, xlc = o.xlcof, c41 = o.con41, x1m = o.x1mth2, x7 = o.x7thm1;
      if (o.deep) {
        let zm = o.zmos + ZNS * t, zf = zm + 2 * ZES * sin(zm), sz = sin(zf), f2 = 0.5 * sz * sz - 0.25, f3 = -0.5 * sz * cos(zf);
        let pe = o.se2 * f2 + o.se3 * f3, pinc = o.si2 * f2 + o.si3 * f3, pl = o.sl2 * f2 + o.sl3 * f3 + o.sl4 * sz;
        let pgh = o.sgh2 * f2 + o.sgh3 * f3 + o.sgh4 * sz, ph = o.sh2 * f2 + o.sh3 * f3;
        zm = o.zmol + ZNL * t; zf = zm + 2 * ZEL * sin(zm); sz = sin(zf); f2 = 0.5 * sz * sz - 0.25; f3 = -0.5 * sz * cos(zf);
        pe += o.ee2 * f2 + o.e3 * f3; pinc += o.xi2 * f2 + o.xi3 * f3; pl += o.xl2 * f2 + o.xl3 * f3 + o.xl4 * sz;
        pgh += o.xgh2 * f2 + o.xgh3 * f3 + o.xgh4 * sz; ph += o.xh2 * f2 + o.xh3 * f3;
        xincp += pinc; ep += pe;
        sinip = sin(xincp); cosip = cos(xincp);
        if (xincp >= 0.2) {
          ph /= sinip; pgh -= cosip * ph;
          argpp += pgh; nodep += ph; mp += pl;
        } else {
          const so = sin(nodep), co = cos(nodep);
          const alf = sinip * so + ph * co + pinc * cosip * so, bet = sinip * co - ph * so + pinc * cosip * co;
          nodep %= TWO_PI;
          const xls = mp + argpp + cosip * nodep + pl + pgh - pinc * nodep * sinip, old = nodep;
          nodep = atan2(alf, bet);
          if (abs(old - nodep) > PI) nodep += nodep < old ? TWO_PI : -TWO_PI;
          mp += pl;
          argpp = xls - mp - cosip * nodep;
        }
        if (xincp < 0) { xincp = -xincp; nodep += PI; argpp -= PI }
        if (!(ep >= 0 && ep <= 1)) return false;
        sinip = sin(xincp); cosip = cos(xincp);
        ay = -0.5 * J3OJ2 * sinip; xlc = xlcof(sinip, cosip);
        const c2 = cosip * cosip;
        c41 = 3 * c2 - 1; x1m = 1 - c2; x7 = 7 * c2 - 1;
      }
      const axnl = ep * cos(argpp);
      let temp = 1 / (am * (1 - ep * ep));
      const aynl = ep * sin(argpp) + temp * ay;
      const u = (mp + argpp + nodep + temp * xlc * axnl - nodep) % TWO_PI;
      let eo = u, s = 0, c = 0;
      for (let k = 0; k < 10; k++) {
        s = sin(eo); c = cos(eo);
        const d = (u - aynl * c + axnl * s - eo) / (1 - c * axnl - s * aynl);
        eo += max(-0.95, min(0.95, d));
        if (abs(d) < 1e-12) break;
      }
      const ecose = axnl * c + aynl * s, esine = axnl * s - aynl * c, el2 = axnl * axnl + aynl * aynl, pl = am * (1 - el2);
      if (!(pl >= 0)) return false;
      const rl = am * (1 - ecose), rdotl = sqrt(am) * esine / rl, rvdotl = sqrt(pl) / rl, betal = sqrt(1 - el2);
      temp = esine / (1 + betal);
      const sinu = am / rl * (s - aynl - axnl * temp), cosu = am / rl * (c - axnl + aynl * temp);
      let su = atan2(sinu, cosu);
      const sin2u = 2 * cosu * sinu, cos2u = 1 - 2 * sinu * sinu, p1 = 0.5 * J2 / pl, p2 = p1 / pl;
      const mrt = rl * (1 - 1.5 * p2 * betal * c41) + 0.5 * p1 * x1m * cos2u;
      su -= 0.25 * p2 * x7 * sin2u;
      const xn = nodep + 1.5 * p2 * cosip * sin2u, xi = xincp + 1.5 * p2 * cosip * sinip * cos2u;
      const mvt = rdotl - nm * p1 * x1m * sin2u / XKE, rvdot = rvdotl + nm * p1 * (x1m * cos2u + 1.5 * c41) / XKE;
      if (!(mrt >= 1)) return false;
      const ssu = sin(su), csu = cos(su), sn = sin(xn), cn = cos(xn), si = sin(xi), ci = cos(xi), xmx = -sn * ci, xmy = cn * ci;
      const ux = xmx * ssu + cn * csu, uy = xmy * ssu + sn * csu, uz = si * ssu;
      const vx = xmx * csu - cn * ssu, vy = xmy * csu - sn * ssu, vz = si * csu, vk = R * XKE / 60;
      out[0] = mrt * ux * R; out[1] = mrt * uy * R; out[2] = mrt * uz * R;
      out[3] = (mvt * ux + rvdot * vx) * vk; out[4] = (mvt * uy + rvdot * vy) * vk; out[5] = (mvt * uz + rvdot * vz) * vk;
      return true;
    }
  }

  /* ---------------- Astro: observer geometry and low-precision Sun, Moon and planets ---------------- */
  const AU = 149597870.7;
  const jd = ms => ms / 86400000.0 + 2440587.5;

  /** A place on the ground (WGS-84) at an instant, in the same inertial frame as Sgp4 output. */
  class Observer {
    constructor(latDeg, lonDeg, altM, jdate) {
      const lat = rad(latDeg), lst = gmst(jdate) + rad(lonDeg), h = altM / 1000;
      this.sl = sin(lat); this.cl = cos(lat); this.st = sin(lst); this.ct = cos(lst);
      const a = 6378.137, e2 = 0.00669437999014, n = a / sqrt(1 - e2 * this.sl * this.sl);
      this.x = (n + h) * this.cl * this.ct; this.y = (n + h) * this.cl * this.st; this.z = (n * (1 - e2) + h) * this.sl;
    }
    /** [azimuth deg, elevation deg, range km] of an inertial position in km. */
    look(px, py, pz) {
      const dx = px - this.x, dy = py - this.y, dz = pz - this.z, c = this.ct * dx + this.st * dy;
      const east = -this.st * dx + this.ct * dy, north = -this.sl * c + this.cl * dz, up = this.cl * c + this.sl * dz;
      const az = deg(atan2(east, north));
      return [az < 0 ? az + 360 : az, deg(atan2(up, hypot(east, north))), sqrt(dx * dx + dy * dy + dz * dz)];
    }
  }

  // JPL approximate elements 1800-2050: a, e, I, L, long.peri, node, then rates per century (E. M. Standish)
  const NAMES = ['Mercury', 'Venus', 'Earth', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];
  const EL = [
    [0.38709927, 0.20563593, 7.00497902, 252.25032350, 77.45779628, 48.33076593, 0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081],
    [0.72333566, 0.00677672, 3.39467605, 181.97909950, 131.60246718, 76.67984255, 0.00000390, -0.00004107, -0.00078890, 58517.81538729, 0.00268329, -0.27769418],
    [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0, 0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0],
    [1.52371034, 0.09339410, 1.84969142, -4.55343205, -23.94362959, 49.55953891, 0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343],
    [5.20288700, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909, -0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106],
    [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448, -0.00125060, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794],
    [19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.95427630, 74.01692503, -0.00196176, -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589],
    [30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574, 0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664]];

  /** Heliocentric J2000 ecliptic position, AU. */
  function helio(p, jdate) {
    const t = (jdate - 2451545.0) / 36525, k = [];
    for (let i = 0; i < 6; i++) k[i] = EL[p][i] + EL[p][i + 6] * t;
    const w = rad(k[4] - k[5]), o = rad(k[5]), inc = rad(k[2]), e = k[1];
    const m = rad((k[3] - k[4]) % 360);
    let E = m + e * sin(m);
    for (let i = 0; i < 8; i++) E -= (E - e * sin(E) - m) / (1 - e * cos(E));
    const xp = k[0] * (cos(E) - e), yp = k[0] * sqrt(1 - e * e) * sin(E);
    const cw = cos(w), sw = sin(w), co = cos(o), so = sin(o), ci = cos(inc), si = sin(inc);
    return [(cw * co - sw * so * ci) * xp + (-sw * co - cw * so * ci) * yp,
      (cw * so + sw * co * ci) * xp + (-sw * so + cw * co * ci) * yp, sw * si * xp + cw * si * yp];
  }
  const eclToEq = (v, eps) => [v[0], v[1] * cos(eps) - v[2] * sin(eps), v[1] * sin(eps) + v[2] * cos(eps)];

  /** Precess a J2000 equatorial vector to the equator and equinox of date (IAU 1976). */
  function precess(v, jdate) {
    const t = (jdate - 2451545.0) / 36525, as = PI / 648000;
    const ze = (2306.2181 + (0.30188 + 0.017998 * t) * t) * t * as, z = (2306.2181 + (1.09468 + 0.018203 * t) * t) * t * as;
    const th = (2004.3109 - (0.42665 + 0.041833 * t) * t) * t * as;
    const x1 = cos(ze) * v[0] - sin(ze) * v[1], y1 = sin(ze) * v[0] + cos(ze) * v[1];
    const x2 = cos(th) * x1 - sin(th) * v[2], z2 = sin(th) * x1 + cos(th) * v[2];
    return [cos(z) * x2 - sin(z) * y1, sin(z) * x2 + cos(z) * y1, z2];
  }

  /** Geocentric Sun, km, equator of date. */
  function sun(jdate) { const e = helio(2, jdate); return precess(eclToEq([-e[0] * AU, -e[1] * AU, -e[2] * AU], rad(23.43928)), jdate) }

  /** Geocentric Moon, km, equator of date (after P. Schlyter). */
  function moon(jdate) {
    const r360 = d => rad(d % 360);
    const d = jdate - 2451543.5, N = r360(125.1228 - 0.0529538083 * d), i = r360(5.1454), w = r360(318.0634 + 0.1643573223 * d);
    const e = 0.0549, M = r360(115.3654 + 13.0649929509 * d);
    let E = M + e * sin(M);
    for (let k = 0; k < 8; k++) E -= (E - e * sin(E) - M) / (1 - e * cos(E));
    const xv = 60.2666 * (cos(E) - e), yv = 60.2666 * sqrt(1 - e * e) * sin(E), v = atan2(yv, xv);
    let r = hypot(xv, yv);
    const xh = r * (cos(N) * cos(v + w) - sin(N) * sin(v + w) * cos(i)), yh = r * (sin(N) * cos(v + w) + cos(N) * sin(v + w) * cos(i));
    let lon = deg(atan2(yh, xh)), lat = deg(asin(sin(v + w) * sin(i)));
    const Ms = r360(356.0470 + 0.9856002585 * d), Ls = Ms + r360(282.9404 + 4.70935e-5 * d), Lm = M + w + N, D = Lm - Ls, F = Lm - N;
    lon += -1.274 * sin(M - 2 * D) + 0.658 * sin(2 * D) - 0.186 * sin(Ms) - 0.059 * sin(2 * M - 2 * D) - 0.057 * sin(M - 2 * D + Ms)
      + 0.053 * sin(M + 2 * D) + 0.046 * sin(2 * D - Ms) + 0.041 * sin(M - Ms) - 0.035 * sin(D) - 0.031 * sin(M + Ms)
      - 0.015 * sin(2 * F - 2 * D) + 0.011 * sin(M - 4 * D);
    lat += -0.173 * sin(F - 2 * D) - 0.055 * sin(M - F - 2 * D) - 0.046 * sin(M + F - 2 * D) + 0.033 * sin(F + 2 * D) + 0.017 * sin(2 * M + F);
    r = (r - 0.58 * cos(M - 2 * D) - 0.46 * cos(2 * D)) * 6378.14;
    const lo = rad(lon), la = rad(lat);
    return eclToEq([r * cos(lo) * cos(la), r * sin(lo) * cos(la), r * sin(la)], rad(23.4393 - 3.563e-7 * d));
  }

  const norm = a => sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
  const angle = (a, b) => acos(max(-1, min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / norm(a) / norm(b))));

  /** [{name, pos (km, equator of date), illum}] for the Sun, Moon and planets. */
  function bodies(jdate) {
    const out = [], s = sun(jdate), m = moon(jdate), earth = helio(2, jdate);
    out.push({name: 'Sun', pos: s, illum: 1});
    out.push({name: 'Moon', pos: m, illum: (1 - cos(angle(s, m))) / 2});
    for (let p = 0; p < 8; p++) {
      if (p == 2) continue;
      let h = null, g = null, tau = 0;
      for (let k = 0; k < 2; k++) {   // one light-time correction
        h = helio(p, jdate - tau);
        g = [h[0] - earth[0], h[1] - earth[1], h[2] - earth[2]];
        tau = norm(g) * 0.0057755183;
      }
      const illum = (1 + cos(angle(h, g))) / 2;
      out.push({name: NAMES[p], pos: precess(eclToEq(g.map(x => x * AU), rad(23.43928)), jdate), illum});
    }
    return out;
  }

  /** True when a satellite (km) is outside Earth's shadow. */
  function sunlit(p, s) {
    const n = norm(s), along = (p[0] * s[0] + p[1] * s[1] + p[2] * s[2]) / n;
    return along > 0 || sqrt(max(0, p[0] * p[0] + p[1] * p[1] + p[2] * p[2] - along * along)) > 6378.0;
  }

  root.Orbit = {Sgp4, gmst, jd, Observer, sun, moon, bodies, sunlit, angle, helio};
})(typeof globalThis != 'undefined' ? globalThis : self);
