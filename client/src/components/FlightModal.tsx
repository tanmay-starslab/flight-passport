import { useEffect, useMemo, useState } from 'react';
import { AirplaneTakeoff, X } from '@phosphor-icons/react';
import {
  estimateFlightDurationMinutes,
  formatDuration,
  getAirline,
  getAirport,
  haversineDistanceKm,
  kmToMiles,
  searchAirports,
} from '@shared/airports';
import type { Airport, FlightRecord } from '@shared/types';

interface FlightModalProps {
  open: boolean;
  flight?: FlightRecord | null;
  defaultPassengerName?: string;
  onClose: () => void;
  onSave: (payload: Partial<FlightRecord>, existingId?: string) => Promise<void>;
}

interface AirportInputProps {
  label: string;
  value: string;
  onChange: (iata: string) => void;
  placeholder: string;
}

function AirportAutocomplete({ label, value, onChange, placeholder }: AirportInputProps) {
  const [query, setQuery] = useState(value);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setQuery(value);
  }, [value]);

  const matches = useMemo(() => {
    const q = query.trim();
    if (!q) return searchAirports('').slice(0, 6);
    return searchAirports(q).slice(0, 8);
  }, [query]);

  const resolved = getAirport(value);

  return (
    <div className="relative">
      <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
        {label}
      </label>
      <input
        type="text"
        value={query}
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          window.setTimeout(() => setOpen(false), 160);
        }}
        onChange={(e) => {
          const val = e.target.value;
          setQuery(val);
          setOpen(true);
          const upper = val.trim().toUpperCase();
          if (upper.length === 3 && getAirport(upper)) {
            onChange(upper);
          } else if (upper.length === 3) {
            onChange(upper);
          }
        }}
        className="w-full rounded-xl border border-white/10 bg-[#06090F] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8]/60 focus:outline-none"
      />
      {resolved && (
        <div className="mt-1 truncate text-xs text-slate-400">
          <span className="font-mono-telemetry text-[#F5B041]">{resolved.iata}</span> ·{' '}
          {resolved.city}, {resolved.country}
        </div>
      )}
      {open && matches.length > 0 && (
        <div className="absolute left-0 right-0 top-[4.25rem] z-30 max-h-56 overflow-y-auto rounded-xl border border-white/12 bg-[#0B101B] p-1 shadow-2xl">
          {matches.map((ap: Airport) => (
            <button
              key={ap.iata}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                setQuery(ap.iata);
                onChange(ap.iata);
                setOpen(false);
              }}
              className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs transition hover:bg-white/[0.06]"
            >
              <span className="truncate text-slate-200">
                <strong className="font-mono-telemetry text-[#F5B041]">{ap.iata}</strong> —{' '}
                {ap.city} ({ap.name})
              </span>
              <span className="ml-2 shrink-0 font-mono-telemetry text-[11px] text-slate-400">
                {ap.countryCode}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function FlightModal({
  open,
  flight,
  defaultPassengerName,
  onClose,
  onSave,
}: FlightModalProps) {
  const [date, setDate] = useState('2025-01-15');
  const [departureTime, setDepartureTime] = useState('');
  const [arrivalTime, setArrivalTime] = useState('');
  const [origin, setOrigin] = useState('DEL');
  const [destination, setDestination] = useState('BLR');
  const [airlineCode, setAirlineCode] = useState('');
  const [flightNumber, setFlightNumber] = useState('');
  const [durationOverride, setDurationOverride] = useState('');
  const [aircraft, setAircraft] = useState('');
  const [seat, setSeat] = useState('');
  const [cabin, setCabin] = useState('');
  const [pnr, setPnr] = useState('');
  const [passengerName, setPassengerName] = useState(defaultPassengerName || '');
  const [status, setStatus] = useState<'confirmed' | 'cancelled'>('confirmed');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (flight) {
      setDate(flight.date);
      setDepartureTime(flight.departureTime || '');
      setArrivalTime(flight.arrivalTime || '');
      setOrigin(flight.origin);
      setDestination(flight.destination);
      setAirlineCode(flight.airlineCode || '');
      setFlightNumber(flight.flightNumber || '');
      setDurationOverride(
        flight.durationEstimated ? '' : String(flight.durationMinutes || '')
      );
      setAircraft(flight.aircraft || '');
      setSeat(flight.seat || '');
      setCabin(flight.cabin || '');
      setPnr(flight.pnr || '');
      setPassengerName(flight.passengerName || defaultPassengerName || '');
      setStatus(flight.status);
      setNotes(flight.notes || '');
    } else {
      setDate(new Date().toISOString().slice(0, 10));
      setDepartureTime('');
      setArrivalTime('');
      setOrigin('DEL');
      setDestination('BLR');
      setAirlineCode('');
      setFlightNumber('');
      setDurationOverride('');
      setAircraft('');
      setSeat('');
      setCabin('');
      setPnr('');
      setPassengerName(defaultPassengerName || '');
      setStatus('confirmed');
      setNotes('');
    }
  }, [open, flight, defaultPassengerName]);

  const previewMetrics = useMemo(() => {
    const a = getAirport(origin.trim().toUpperCase());
    const b = getAirport(destination.trim().toUpperCase());
    if (!a || !b) return null;
    const km = Math.round(haversineDistanceKm(a.lat, a.lon, b.lat, b.lon));
    const miles = Math.round(kmToMiles(km));
    const estMins = estimateFlightDurationMinutes(km);
    const parsedOverride = Number(durationOverride);
    const mins =
      durationOverride.trim() && Number.isFinite(parsedOverride) && parsedOverride > 0
        ? Math.round(parsedOverride)
        : estMins;
    return { a, b, km, miles, mins, estimated: !durationOverride.trim() };
  }, [origin, destination, durationOverride]);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const o = origin.trim().toUpperCase();
    const d = destination.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(o) || !/^[A-Z]{3}$/.test(d)) {
      setError('Origin and destination must be valid 3-letter IATA airport codes.');
      return;
    }
    if (!date) {
      setError('Flight date is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const codeUpper = airlineCode.trim().toUpperCase();
      const airline = codeUpper ? getAirline(codeUpper) : undefined;
      const overrideMins = Number(durationOverride);
      const payload: Partial<FlightRecord> = {
        date,
        departureTime: departureTime.trim() || undefined,
        arrivalTime: arrivalTime.trim() || undefined,
        origin: o,
        destination: d,
        airlineCode: codeUpper || undefined,
        airlineName: airline?.name,
        flightNumber: flightNumber.trim().toUpperCase() || undefined,
        durationMinutes:
          durationOverride.trim() && Number.isFinite(overrideMins) && overrideMins > 0
            ? Math.round(overrideMins)
            : previewMetrics?.mins,
        durationEstimated: !durationOverride.trim(),
        distanceKm: previewMetrics?.km,
        distanceMiles: previewMetrics?.miles,
        aircraft: aircraft.trim() || undefined,
        seat: seat.trim().toUpperCase() || undefined,
        cabin: cabin.trim() || undefined,
        pnr: pnr.trim().toUpperCase() || undefined,
        passengerName: passengerName.trim() || undefined,
        status,
        notes: notes.trim() || undefined,
      };
      await onSave(payload, flight?.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save flight.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md">
      <div className="bezel-outer max-h-[92vh] w-full max-w-2xl overflow-hidden shadow-2xl">
        <div className="bezel-inner flex max-h-[calc(92vh-0.75rem)] flex-col">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/[0.05] text-[#F5B041] ring-1 ring-white/10">
                <AirplaneTakeoff size={20} weight="light" />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold tracking-tight text-white">
                  {flight ? 'Edit Flight Leg' : 'Add Flight Manually'}
                </h2>
                <p className="text-xs text-slate-400">
                  Distance and flight time calculate automatically from IATA coordinates.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-full p-2 text-slate-400 transition hover:bg-white/[0.06] hover:text-white"
              aria-label="Close modal"
            >
              <X size={18} weight="regular" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="overflow-y-auto px-6 py-5">
            {error && (
              <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
                {error}
              </div>
            )}

            {/* Live Route Preview Banner */}
            {previewMetrics && (
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <span className="font-mono-telemetry text-base font-semibold text-[#F5B041]">
                    {previewMetrics.a.iata}
                  </span>
                  <span className="text-xs text-slate-500">→</span>
                  <span className="font-mono-telemetry text-base font-semibold text-[#38BDF8]">
                    {previewMetrics.b.iata}
                  </span>
                  <span className="hidden text-xs text-slate-400 sm:inline">
                    ({previewMetrics.a.city} → {previewMetrics.b.city})
                  </span>
                </div>
                <div className="flex items-center gap-4 font-mono-telemetry text-xs text-slate-300">
                  <span>{previewMetrics.km.toLocaleString()} km</span>
                  <span>{previewMetrics.miles.toLocaleString()} mi</span>
                  <span className="text-[#38BDF8]">
                    {formatDuration(previewMetrics.mins)}
                    {previewMetrics.estimated ? ' (est.)' : ''}
                  </span>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <AirportAutocomplete
                label="Origin (IATA)"
                value={origin}
                onChange={setOrigin}
                placeholder="DEL or Delhi"
              />
              <AirportAutocomplete
                label="Destination (IATA)"
                value={destination}
                onChange={setDestination}
                placeholder="BLR or Bengaluru"
              />

              <div>
                <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                  Flight Date
                </label>
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-[#06090F] px-3.5 py-2.5 text-sm text-white focus:border-[#38BDF8]/60 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                    Departs
                  </label>
                  <input
                    type="time"
                    value={departureTime}
                    onChange={(e) => setDepartureTime(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-[#06090F] px-3 py-2.5 text-sm text-white focus:border-[#38BDF8]/60 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                    Arrives
                  </label>
                  <input
                    type="time"
                    value={arrivalTime}
                    onChange={(e) => setArrivalTime(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-[#06090F] px-3 py-2.5 text-sm text-white focus:border-[#38BDF8]/60 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                    Airline Code
                  </label>
                  <input
                    type="text"
                    maxLength={3}
                    placeholder="6E, AI, EK"
                    value={airlineCode}
                    onChange={(e) => setAirlineCode(e.target.value.toUpperCase())}
                    className="w-full rounded-xl border border-white/10 bg-[#06090F] px-3.5 py-2.5 font-mono-telemetry text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8]/60 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                    Flight #
                  </label>
                  <input
                    type="text"
                    placeholder="6E 2134"
                    value={flightNumber}
                    onChange={(e) => setFlightNumber(e.target.value.toUpperCase())}
                    className="w-full rounded-xl border border-white/10 bg-[#06090F] px-3.5 py-2.5 font-mono-telemetry text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8]/60 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                    Duration (min)
                  </label>
                  <input
                    type="number"
                    min={1}
                    placeholder={previewMetrics ? `Auto (${previewMetrics.mins})` : 'Auto'}
                    value={durationOverride}
                    onChange={(e) => setDurationOverride(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-[#06090F] px-3.5 py-2.5 font-mono-telemetry text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8]/60 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                    Status
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as 'confirmed' | 'cancelled')}
                    className="w-full rounded-xl border border-white/10 bg-[#06090F] px-3 py-2.5 text-sm text-white focus:border-[#38BDF8]/60 focus:outline-none"
                  >
                    <option value="confirmed">Confirmed</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 sm:col-span-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                    Aircraft
                  </label>
                  <input
                    type="text"
                    placeholder="A321neo"
                    value={aircraft}
                    onChange={(e) => setAircraft(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-[#06090F] px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8]/60 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                    Seat
                  </label>
                  <input
                    type="text"
                    placeholder="14A"
                    value={seat}
                    onChange={(e) => setSeat(e.target.value.toUpperCase())}
                    className="w-full rounded-xl border border-white/10 bg-[#06090F] px-3 py-2.5 font-mono-telemetry text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8]/60 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                    Cabin
                  </label>
                  <input
                    type="text"
                    placeholder="Economy"
                    value={cabin}
                    onChange={(e) => setCabin(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-[#06090F] px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8]/60 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                  PNR / Booking Ref
                </label>
                <input
                  type="text"
                  placeholder="XYZ123"
                  value={pnr}
                  onChange={(e) => setPnr(e.target.value.toUpperCase())}
                  className="w-full rounded-xl border border-white/10 bg-[#06090F] px-3.5 py-2.5 font-mono-telemetry text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8]/60 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                  Passenger Name
                </label>
                <input
                  type="text"
                  placeholder="Tanmay Singh"
                  value={passengerName}
                  onChange={(e) => setPassengerName(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-[#06090F] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8]/60 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                  Notes
                </label>
                <input
                  type="text"
                  placeholder="Window seat over the Alps..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-[#06090F] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8]/60 focus:outline-none"
                />
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-3 border-t border-white/[0.08] pt-4">
              <button
                type="button"
                onClick={onClose}
                className="rounded-full px-5 py-2.5 text-xs font-semibold text-slate-300 transition hover:bg-white/[0.06] hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-full bg-[#F5B041] px-6 py-2.5 text-xs font-bold text-[#06090F] shadow-lg transition hover:brightness-110 disabled:opacity-50"
              >
                {saving ? 'Saving...' : flight ? 'Update Flight' : 'Save Flight'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
