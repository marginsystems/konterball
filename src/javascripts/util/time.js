/**
 * Implementation of JS setTimeout and setInterval functions. The core
 * difference is that there is a custom step function that the user can choose
 * to call or not to call.
 */

let nextTimerId = 1;
function makeKey() {
  nextTimerId += 1;
  return `t${nextTimerId}_${Math.random().toString(36).slice(2, 10)}`;
}

export default class Time {
  constructor() {
    this.timeouts = {};
    this.intervals = {};
  }

  setTimeout(callback, delay) {
    const key = makeKey();
    this.timeouts[key] = {
      callback,
      delay: Date.now() + delay,
    };
    return key;
  }

  setInterval(callback, interval) {
    const key = makeKey();
    this.intervals[key] = {
      callback,
      interval,
      next: Date.now() + interval,
    };
    return key;
  }

  clearTimeout(key) {
    delete this.timeouts[key];
  }

  clearInterval(key) {
    delete this.intervals[key];
  }

  step() {
    const now = Date.now();
    Object.keys(this.timeouts).forEach(key => {
      if (this.timeouts[key] && now >= this.timeouts[key].delay) {
        const cb = this.timeouts[key].callback;
        delete this.timeouts[key];
        cb();
      }
    });

    Object.keys(this.intervals).forEach(key => {
      if (this.intervals[key] && now >= this.intervals[key].next) {
        this.intervals[key].callback();
        while (this.intervals[key] && now >= this.intervals[key].next) {
          this.intervals[key].next += this.intervals[key].interval;
        }
      }
    });
  }
}
