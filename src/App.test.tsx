import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import boston from '../public/study.default.json';
import example from './test/fixtures/study.example.json';
import { studySchema } from './content/schema';
import { App } from './App';

const study = studySchema.parse(example);
async function begin(content = study) {
  const user = userEvent.setup();
  render(<App initialStudy={content} />);
  await user.click(screen.getByRole('button', { name: /Start Study/ }));
  await user.click(screen.getByRole('button', { name: /Begin scenario/ }));
  return user;
}

describe('participant and researcher flows', () => {
  it('submits only after Finish, preserves the same payload on retry and waits for confirmation', async () => {
    const oneTask = structuredClone(study);
    oneTask.scenarios = oneTask.scenarios.slice(0, 1);
    oneTask.scenarios[0].checkpoints = oneTask.scenarios[0].checkpoints.slice(0, 1);
    const submit = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ saved: false }, { status: 502 }))
      .mockResolvedValueOnce(Response.json({ saved: true }));
    vi.stubGlobal('fetch', submit);
    vi.stubEnv('VITE_SITE_RESULTS_ENABLED', 'true');
    try {
      const user = userEvent.setup();
      render(<App initialStudy={oneTask} />);
      await user.click(screen.getByRole('button', { name: 'Start Study' }));
      await user.click(screen.getByRole('button', { name: 'Begin scenario' }));
      await user.click(screen.getByRole('radio', { name: /I’d compare the hotels and make this choice myself/ }));
      expect(submit).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'Finish study' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('couldn’t confirm');
      expect(screen.getByRole('button', { name: /Download responses/ })).toBeEnabled();
      await user.click(screen.getByRole('button', { name: 'Retry saving responses' }));
      expect(await screen.findByText('Your responses were saved')).toBeVisible();
      expect(submit).toHaveBeenCalledTimes(2);
      expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0]);
      const [url, init] = submit.mock.calls[0];
      expect(url).toBe('/api/submit');
      const payload = JSON.parse(init?.body as string);
      expect(Object.values(payload.answers)).toEqual(['manual']);
      expect(init?.body).not.toContain('Could you help me pick a hotel?');
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('shows the default study in order through reservation preparation, payment and recovery', async () => {
    const fetchStudy = vi.fn(async () => new Response(JSON.stringify(boston)));
    vi.stubGlobal('fetch', fetchStudy);
    try {
      const user = userEvent.setup();
      render(<App />);
      expect(await screen.findByRole('heading', { name: boston.title })).toBeVisible();
      expect(fetchStudy).toHaveBeenCalledWith('/study.default.json', expect.any(Object));
      const welcome = within(screen.getByRole('region', { name: 'About this study' }));
      expect(welcome.getAllByRole('listitem').map(item => item.querySelector('strong')?.textContent)).toEqual([
        'Planning your trip:', 'Preparing your reservations:', 'Completing the purchase:',
      ]);
      await user.click(screen.getByRole('button', { name: 'Start Study' }));
      const brief = within(screen.getByRole('region', { name: 'A Trip from Chicago to Boston' }));
      const rows = within(brief.getByRole('table')).getAllByRole('row').slice(1);
      expect(rows.map(row => within(row).getAllByRole('cell').map(cell => cell.textContent))).toEqual([
        ['1. Tight budget, tight schedule', '$350', '9 a.m.–noon'],
        ['2. Tight budget, flexible schedule', '$350', 'Any time'],
        ['3. Flexible budget, tight schedule', '$700', '9 a.m.–noon'],
        ['4. Flexible budget, flexible schedule', '$700', 'Any time'],
      ]);
      expect(brief.getByText('Choose the response that best matches how you’d want the chatbot to help. You can also choose to handle the task yourself.')).toBeVisible();
      expect(screen.queryByText('Hotel task assumptions')).not.toBeInTheDocument();
      expect(screen.queryByText('Rental task assumptions')).not.toBeInTheDocument();
      expect(screen.queryByText('Rental-car budget')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Begin scenarios' }));
      expect(screen.getByRole('heading', { name: 'Finding and choosing a flight' })).toBeVisible();
      const replies = screen.getAllByRole('radio');
      const comparison = screen.getByRole('radio', { name: /Chatbot searches; I choose/ });
      const manual = screen.getByRole('radio', { name: /Search and choose myself/ });
      const followUp = screen.getByRole('region', { name: 'Optional follow-up' });
      expect(within(followUp).getByRole('textbox', { name: 'Why did you choose this approach?' })).toHaveAccessibleDescription('A short answer is fine.');
      expect(replies).toHaveLength(5);
      expect(replies.at(-1)).toBe(manual);
      expect(screen.getByRole('heading', { name: 'Which chatbot response would best help you choose a flight?' })).toBeVisible();
      expect(screen.getByText('Focus on how the chatbot presents the options and helps you decide. If you’d prefer to search and choose on your own, select the manual option.')).toBeVisible();
      expect(manual.parentElement).toBe(comparison.parentElement);
      expect(manual.querySelector('.action-card .action-radio')).toBeVisible();
      expect(comparison.querySelector('.lucide-bot')).toBeVisible();
      expect(manual.compareDocumentPosition(followUp) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(within(comparison).getByText('HarborLink Airways HL 112')).toBeVisible();
      expect(within(comparison).getByText('ORD 9:10 a.m. CT')).toBeVisible();
      expect(within(comparison).getByText('$320 total')).toBeVisible();
      const recommendation = screen.getByRole('radio', { name: /Chatbot recommends a shortlist; I choose/ });
      const singleRecommendation = screen.getByRole('radio', { name: /Chatbot recommends one option/ });
      const flightDetails = (option: HTMLElement) => within(option).getAllByRole('listitem').map(item => item.textContent);
      expect(flightDetails(comparison)).toHaveLength(2);
      expect(flightDetails(recommendation)).toHaveLength(2);
      expect(flightDetails(singleRecommendation)).toEqual([flightDetails(recommendation)[1]]);
      expect(recommendation).toHaveTextContent('HL 112 saves $25. LF 222 departs in your preferred time window.');
      expect(singleRecommendation).toHaveTextContent('it departs in your preferred time window');
      expect(singleRecommendation).toHaveTextContent('costs $25 more than the earlier flight.');
      expect(recommendation).toHaveTextContent('You make the final choice, or keep looking.');
      expect(recommendation).not.toHaveTextContent(/approve/i);
      expect(singleRecommendation).toHaveTextContent('You make the final choice.');
      await user.click(comparison);
      await user.click(manual);
      expect(comparison).toHaveAttribute('aria-checked', 'false');
      expect(manual).toHaveAttribute('aria-checked', 'true');
      await user.click(screen.getByRole('button', { name: 'Next task' }));
      expect(screen.getByRole('heading', { name: 'Finding and choosing a flight' })).toBeVisible();
      expect(screen.getByText('Boston · Tight budget, flexible schedule')).toBeVisible();
      const changedSchedule = screen.getByText(/^What changed since the last scenario/);
      expect(Array.from(changedSchedule.querySelectorAll('strong'), node => node.textContent)).toEqual([
        'any time on Friday', 'no preferred departure time',
      ]);
      const question = screen.getByRole('heading', { name: /Which chatbot response would best help you choose a flight/ });
      expect(question.querySelector('strong')).toHaveTextContent('choose a flight');
      expect(screen.getByText(/Your \$350 maximum budget is unchanged/)).toBeVisible();
      expect(screen.queryByText('Consider the tradeoff between price and departure time.')).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Flight reservation' })).not.toBeInTheDocument();
      const secondComparison = screen.getByRole('radio', { name: /Chatbot searches; I choose/ });
      const secondRecommendation = screen.getByRole('radio', { name: /Chatbot recommends a shortlist; I choose/ });
      const secondSingleRecommendation = screen.getByRole('radio', { name: /Chatbot recommends one option/ });
      expect(flightDetails(secondComparison)).toHaveLength(6);
      expect(flightDetails(secondRecommendation)).toHaveLength(3);
      expect(secondRecommendation).toHaveTextContent('I found 6 flights that meet your requirements. Here are 3 I recommend comparing.');
      expect(flightDetails(secondSingleRecommendation)).toHaveLength(1);
      expect(secondRecommendation).toHaveTextContent('For the lowest price, choose LF 214.');
      expect(secondRecommendation).toHaveTextContent('You make the final choice.');
      expect(secondRecommendation).not.toHaveTextContent(/approve|preferred window/i);
      expect(secondSingleRecommendation).toHaveTextContent('I recommend HarborLink HL 120 ($310).');
      expect(secondSingleRecommendation).toHaveTextContent('costs $45 more than the cheapest flight.');
      expect(secondSingleRecommendation).toHaveTextContent('You make the final choice.');
      await user.click(screen.getByRole('radio', { name: /Chatbot shows the full list and recommends one option/ }));
      await user.click(screen.getByRole('button', { name: /^Back$/ }));
      expect(screen.getByRole('radio', { name: /Search and choose myself/ })).toHaveAttribute('aria-checked', 'true');
      await user.click(screen.getByRole('button', { name: 'Next task' }));
      expect(screen.getByRole('radio', { name: /Chatbot shows the full list and recommends one option/ })).toHaveAttribute('aria-checked', 'true');
      await user.click(screen.getByRole('button', { name: 'Next task' }));
      expect(screen.getByText('Boston · Flexible budget, tight schedule')).toBeVisible();
      expect(screen.getByRole('heading', { name: 'Finding and choosing a flight' })).toBeVisible();
      await user.click(screen.getAllByRole('radio')[0]);
      await user.click(screen.getByRole('button', { name: 'Next task' }));
      expect(screen.getByText('Boston · Flexible budget, flexible schedule')).toBeVisible();
      expect(screen.getByRole('heading', { name: 'Finding and choosing a flight' })).toBeVisible();
      await user.click(screen.getAllByRole('radio')[0]);
      await user.click(screen.getByRole('button', { name: 'Next section' }));
      const hotelBrief = within(screen.getByRole('region', { name: 'Hotel scenarios' }));
      const hotelRows = within(hotelBrief.getByRole('table')).getAllByRole('row').slice(1);
      const flexibleDates = 'Thursday–Sunday, Friday–Monday, or Saturday–Tuesday';
      expect(hotelRows.map(row => within(row).getAllByRole('cell').map(cell => cell.textContent))).toEqual([
        ['1. Tight budget, tight schedule', '$600', 'Friday–Monday'],
        ['2. Tight budget, flexible schedule', '$600', flexibleDates],
        ['3. Flexible budget, tight schedule', '$1,050', 'Friday–Monday'],
        ['4. Flexible budget, flexible schedule', '$1,050', flexibleDates],
      ]);
      expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /^Back$/ }));
      expect(screen.getByRole('heading', { name: 'Finding and choosing a flight' })).toBeVisible();
      expect(screen.getAllByRole('radio')[0]).toHaveAttribute('aria-checked', 'true');
      await user.click(screen.getByRole('button', { name: 'Next section' }));
      await user.click(screen.getByRole('button', { name: 'Begin scenarios' }));
      expect(screen.getByRole('heading', { name: 'Finding and choosing a hotel and room' })).toBeVisible();
      expect(screen.getByRole('heading', { name: 'Which chatbot response would best help you choose a hotel, room, and rate?' })).toBeVisible();
      expect(screen.getByText('Boston · Tight budget, tight schedule')).toBeVisible();
      expect(screen.queryByText(/^Previous task/)).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Flight reservation' })).not.toBeInTheDocument();
      const hotelSearch = screen.getByRole('radio', { name: /Chatbot searches; I choose/ });
      expect(hotelSearch).toHaveTextContent('3 matching hotel/room/date packages across 3 hotels');
      expect(hotelSearch).not.toHaveTextContent(/Garden Square|Parkside Grand/);
      await user.click(hotelSearch);
      await user.click(screen.getByRole('button', { name: 'Clear selection' }));
      expect(screen.getByRole('button', { name: 'Next task' })).toBeDisabled();
      await user.type(screen.getByRole('textbox', { name: 'Why did you choose this approach?' }), 'I would ask for a map first.');
      await user.click(screen.getByRole('button', { name: 'Next task' }));
      expect(screen.getByText('Boston · Tight budget, flexible schedule')).toBeVisible();
      expect(screen.getByRole('heading', { name: 'Finding and choosing a hotel and room' })).toBeVisible();
      expect(screen.getByRole('radio', { name: /Chatbot searches; I choose/ })).toHaveTextContent('8 matching hotel/room/date packages across 4 hotels');
      expect(screen.getByText(/Your whole trip, including transportation, can shift/)).toBeVisible();
      await user.click(screen.getByRole('button', { name: /^Back$/ }));
      expect(screen.getByRole('textbox', { name: 'Why did you choose this approach?' })).toHaveValue('I would ask for a map first.');
      await user.click(screen.getByRole('button', { name: 'Next task' }));
      await user.click(screen.getByRole('radio', { name: /Chatbot recommends a shortlist; I choose/ }));
      await user.click(screen.getByRole('button', { name: 'Next task' }));
      expect(screen.getByText('Boston · Flexible budget, tight schedule')).toBeVisible();
      expect(screen.getByRole('radio', { name: /Chatbot searches; I choose/ })).toHaveTextContent('4 matching hotel/room/date packages across 4 hotels');
      await user.click(screen.getAllByRole('radio')[0]);
      await user.click(screen.getByRole('button', { name: 'Next task' }));
      expect(screen.getByText('Boston · Flexible budget, flexible schedule')).toBeVisible();
      expect(screen.getByRole('radio', { name: /Chatbot searches; I choose/ })).toHaveTextContent('11 matching hotel/room/date packages across 5 hotels');
      expect(screen.queryByRole('heading', { name: 'Finding and choosing a room and rate' })).not.toBeInTheDocument();
      await user.click(screen.getAllByRole('radio')[0]);
      await user.click(screen.getByRole('button', { name: 'Next section' }));
      const rentalBrief = within(screen.getByRole('region', { name: 'Rental car scenarios' }));
      const rentalRows = within(rentalBrief.getByRole('table')).getAllByRole('row').slice(1);
      expect(rentalRows.map(row => within(row).getAllByRole('cell').map(cell => cell.textContent))).toEqual([
        ['1. Tight budget, tight schedule', '$240', 'Friday–Monday'],
        ['2. Tight budget, flexible schedule', '$240', flexibleDates],
        ['3. Flexible budget, tight schedule', '$450', 'Friday–Monday'],
        ['4. Flexible budget, flexible schedule', '$450', flexibleDates],
      ]);
      await user.click(screen.getByRole('button', { name: 'Begin scenarios' }));
      expect(screen.getByRole('heading', { name: 'Finding and choosing a rental car' })).toBeVisible();
      expect(screen.getByRole('heading', { name: 'Which chatbot response would best help you choose a rental car?' })).toBeVisible();
      expect(screen.getByText('Boston · Tight budget, tight schedule')).toBeVisible();
      const rentalSearch = screen.getByRole('radio', { name: /Chatbot searches; I choose/ });
      expect(rentalSearch).toHaveTextContent('3 matching rentals across 3 companies');
      expect(rentalSearch).not.toHaveTextContent(/Beacon Rentals|Park Rentals|Garden Rentals|Metro Rentals|River Rentals/);
      expect(rentalSearch).toHaveTextContent('Harbor Rentals · Compact');
      expect(rentalSearch).toHaveTextContent('West Rentals · Midsize');
      expect(rentalSearch).toHaveTextContent('City Rentals · Compact');
      expect(rentalSearch).toHaveTextContent('Downtown Boston; 25-minute shuttle each way.');
      expect(screen.getByText(/Shuttles are free/)).toHaveTextContent('times include waiting');
      const rentalRecommendation = screen.getByRole('radio', { name: /Chatbot recommends a shortlist; I choose/ });
      expect(rentalRecommendation).toHaveTextContent('City Rentals costs $10 more than Harbor Rentals but saves 10 minutes of shuttle time each way.');
      await user.click(rentalRecommendation);
      await user.click(screen.getByRole('button', { name: 'Next task' }));
      expect(screen.getByText('Boston · Tight budget, flexible schedule')).toBeVisible();
      expect(screen.getByRole('radio', { name: /Chatbot searches; I choose/ })).toHaveTextContent('7 matching rentals across 3 companies');
      expect(screen.getByText(/Your trip can shift/)).toHaveTextContent('without extra flight or hotel costs');
      await user.click(screen.getByRole('button', { name: /^Back$/ }));
      expect(screen.getByRole('radio', { name: /Chatbot recommends a shortlist; I choose/ })).toHaveAttribute('aria-checked', 'true');
      await user.click(screen.getByRole('button', { name: 'Next task' }));
      await user.click(screen.getAllByRole('radio')[0]);
      await user.click(screen.getByRole('button', { name: 'Next task' }));
      expect(screen.getByText('Boston · Flexible budget, tight schedule')).toBeVisible();
      expect(screen.getByRole('radio', { name: /Chatbot searches; I choose/ })).toHaveTextContent('8 matching rentals across 8 companies');
      await user.click(screen.getAllByRole('radio')[0]);
      await user.click(screen.getByRole('button', { name: 'Next task' }));
      expect(screen.getByText('Boston · Flexible budget, flexible schedule')).toBeVisible();
      expect(screen.getByRole('radio', { name: /Chatbot searches; I choose/ })).toHaveTextContent('16 matching rentals across 8 companies');
      expect(screen.getByRole('radio', { name: /Chatbot recommends one option/ })).toHaveTextContent('Beacon Rentals · Compact');
      await user.click(screen.getAllByRole('radio')[0]);
      await user.click(screen.getByRole('button', { name: 'Next section' }));
      const reservationBrief = within(screen.getByRole('region', { name: 'Preparing your reservations' }));
      expect(reservationBrief.getByText(/passenger details, your seat choice, and how many bags/)).toBeVisible();
      await user.click(screen.getByRole('button', { name: 'Begin scenarios' }));
      const reservations = [
        { title: 'Flight reservation', details: /Lakefront Air LF 222 is already selected/ },
        { title: 'Hotel reservation', details: /Common Street is already selected/ },
        { title: 'Rental-car reservation', details: /Beacon Rentals compact car is already selected/ },
      ];
      for (const [index, { title, details }] of reservations.entries()) {
        expect(screen.getByRole('heading', { name: title, level: 1 })).toBeVisible();
        expect(screen.getByRole('heading', { name: 'How would you want the chatbot to help you set up this reservation?' })).toBeVisible();
        expect(screen.getByText(/whether you’d want to review the chatbot’s work/)).toBeVisible();
        expect(screen.getByText(details)).toBeVisible();
        expect(screen.getByText('Nothing will be booked or paid for.')).toBeVisible();
        expect(screen.getAllByRole('radio')).toHaveLength(3);
        const followUp = screen.getByRole('textbox', { name: 'Why did you choose this approach?' });
        expect(followUp).toBeVisible();
        expect(followUp).not.toBeRequired();
        expect(followUp).toHaveValue('');
        for (const other of reservations.filter(page => page.title !== title)) {
          expect(screen.queryByRole('heading', { name: other.title, level: 1 })).not.toBeInTheDocument();
        }
        if (index < reservations.length - 1) {
          await user.click(screen.getByRole('radio', { name: /Chatbot prepares; I review/ }));
          await user.click(screen.getByRole('button', { name: 'Next task' }));
        }
        if (title === 'Hotel reservation') {
          expect(screen.getByRole('heading', { name: 'Recovering from a reservation preparation failure' })).toBeVisible();
          expect(screen.getByRole('heading', { name: 'What would you try first if the chatbot couldn’t set up the reservation?' })).toBeVisible();
          expect(screen.getAllByRole('radio')).toHaveLength(4);
          const retry = screen.getByRole('radio', { name: 'Ask the chatbot to try again using my saved information.' });
          expect(retry.querySelector('.action-radio')).toBeVisible();
          await user.click(retry);
          await user.click(screen.getByRole('button', { name: 'Next task' }));
        }
      }
      expect(screen.queryByText(/flight number/i)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Next section' })).toBeDisabled();
      await user.click(screen.getByRole('radio', { name: /Chatbot prepares; no required review/ }));
      await user.click(screen.getByRole('button', { name: 'Next section' }));
      const paymentBrief = within(screen.getByRole('region', { name: 'Completing the payment' }));
      expect(paymentBrief.getByText(/who should submit the payment and when you’d want to confirm it/)).toBeVisible();
      await user.click(screen.getByRole('button', { name: 'Begin scenarios' }));
      expect(screen.getByRole('heading', { name: 'How would you want the chatbot to help at checkout?' })).toBeVisible();
      expect(screen.getByText('Focus on who you’d want to submit the payment and when you’d want to confirm it.')).toBeVisible();
      expect(screen.getByText(/No real payment will be made/)).toBeVisible();
      expect(screen.getByText(/you complete any required bank or payment-account authentication/)).toHaveTextContent('it asks for your approval before paying');
      expect(screen.getAllByRole('radio')).toHaveLength(3);
      expect(screen.getByRole('radio', { name: /^Pay myself/ })).toBeVisible();
      expect(screen.getByRole('radio', { name: /^Chatbot prepares; I confirm/ })).toHaveTextContent('submits only after I confirm');
      const autoPay = screen.getByRole('radio', { name: /^Chatbot pays without asking again/ });
      expect(autoPay).toHaveTextContent('reservation and total match what I already approved');
      const reasonForPayment = screen.getByRole('textbox', { name: 'Why did you choose this approach?' });
      expect(reasonForPayment).not.toBeRequired();
      expect(reasonForPayment).toHaveValue('');
      expect(screen.getByRole('button', { name: 'Next task' })).toBeDisabled();
      await user.click(autoPay);
      await user.click(screen.getByRole('button', { name: 'Next task' }));
      expect(screen.getByRole('heading', { name: 'Recovering from a payment failure' })).toBeVisible();
      expect(screen.getByRole('heading', { name: 'What would you try first if the chatbot couldn’t submit the payment?' })).toBeVisible();
      expect(screen.getAllByRole('radio')).toHaveLength(4);
      expect(screen.getByRole('button', { name: 'Finish study' })).toBeDisabled();
      await user.click(screen.getByRole('radio', { name: 'Open the payment page and retry the payment myself.' }));
      expect(screen.getByRole('button', { name: 'Finish study' })).toBeEnabled();
    } finally {
      vi.unstubAllGlobals();
    }
  }, 12000);

  it('shows the question and choices immediately without a message or artificial wait', async () => {
    await begin();
    expect(screen.getByText('New task')).toBeVisible();
    expect(screen.queryByRole('textbox', { name: 'Your message' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
    expect(screen.queryByText('What to send')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: study.scenarios[0].checkpoints[0].question })).toBeVisible();
    expect(screen.getByRole('radiogroup', { name: 'Choose an approach' })).toBeVisible();
    expect(screen.queryByText('Alternative responses')).not.toBeInTheDocument();
    const options = study.scenarios[0].checkpoints[0].options;
    expect(screen.getAllByRole('radio')).toHaveLength(options.length);
    options.forEach((option, index) => expect(screen.getAllByRole('radio')[index]).toHaveAccessibleName(option.text));
  });

  it('opens the current scenario from the hamburger without changing the selected reply', async () => {
    const user = await begin();
    expect(screen.queryByRole('banner')).not.toBeInTheDocument();
    expect(screen.queryByText('YOUR STUDY JOURNEY')).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('radio')[1]);
    await user.click(screen.getByRole('button', { name: 'Open travel scenario' }));
    const reminder = screen.getByRole('dialog', { name: 'Travel scenario' });
    expect(within(reminder).getByText('Washington, DC')).toBeVisible();
    expect(within(reminder).getByText('$2,400 total')).toBeVisible();
    await user.click(within(reminder).getByRole('button', { name: 'Back to chat' }));
    expect(screen.queryByRole('dialog', { name: 'Travel scenario' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('radio')[1]).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('button', { name: 'Next task' })).toBeEnabled();
  });
  it('retains latest answers on back navigation, presents independent stimuli and completes', async () => {
    const user = await begin();
    expect(screen.getByRole('button', { name: 'Next task' })).toBeDisabled();
    await user.click(screen.getAllByRole('radio')[1]);
    await user.click(screen.getByRole('button', { name: 'Next task' }));
    expect(screen.getByRole('heading', { name: 'When a plan needs a rethink' })).toBeVisible();
    expect(screen.queryByRole('textbox', { name: 'Your message' })).not.toBeInTheDocument();
    expect(screen.queryByText('Previous task · Finding a place to stay')).not.toBeInTheDocument();
    const stimulus = screen.getByText(/In this independent example, Union Hotel/).textContent;
    await user.click(screen.getByRole('button', { name: /^Back$/ }));
    expect(screen.getAllByRole('radio')[1]).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getAllByRole('radio')[3]);
    await user.click(screen.getByRole('button', { name: 'Next task' }));
    expect(screen.getByText(/In this independent example, Union Hotel/).textContent).toBe(stimulus);
    await user.click(screen.getAllByRole('radio')[0]);
    await user.click(screen.getByRole('button', { name: 'Next scenario' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('A weekend by the coast');
    await user.click(screen.getByRole('button', { name: /Begin scenario/ }));
    expect(screen.queryByText('Previous task · Finding a place to stay')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Your message' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    await user.click(screen.getAllByRole('radio')[1]);
    await user.click(screen.getByRole('button', { name: 'Next task' }));
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    await user.click(screen.getAllByRole('radio')[0]);
    await user.click(screen.getByRole('button', { name: 'Finish study' }));
    expect(screen.getByRole('button', { name: /Download responses/ })).toBeEnabled();
    expect(screen.getByText(/4 checkpoints answered across 2 scenarios/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: /Next participant/ }));
    const dialog = screen.getByRole('dialog', { name: /Ready for/ });
    expect(within(dialog).getByRole('button', { name: /Confirm reset/ })).toBeEnabled();
    await user.click(within(dialog).getByRole('button', { name: /Keep session/ }));
    expect(screen.getByRole('button', { name: /Download responses/ })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: /Next participant/ }));
    await user.click(screen.getByRole('button', { name: /Confirm reset/ }));
    expect(screen.getByRole('button', { name: /Start Study/ })).toBeVisible();
    await user.click(screen.getByRole('button', { name: /Start Study/ }));
    await user.click(screen.getByRole('button', { name: /Begin scenario/ }));
    expect(screen.queryByRole('textbox', { name: 'Your message' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('radio').every(radio => radio.getAttribute('aria-checked') === 'false')).toBe(true);
  });
  it('supports radio arrow keys, Enter selection and disabled back navigation', async () => {
    const content = structuredClone(study);
    content.settings.allowBackNavigation = false;
    const user = userEvent.setup();
    render(<App initialStudy={content} />);
    await user.click(screen.getByRole('button', { name: /Start Study/ }));
    await user.click(screen.getByRole('button', { name: /Begin scenario/ }));
    const radios = screen.getAllByRole('radio');
    radios[0].focus();
    await user.keyboard('{ArrowDown}');
    expect(radios[1]).toHaveFocus();
    expect(radios[1]).toHaveAttribute('aria-checked', 'true');
    await user.keyboard('{End}');
    const manual = screen.getByRole('radio', { name: /I’d compare the hotels and make this choice myself/ });
    expect(manual).toHaveFocus();
    expect(manual).toHaveAttribute('aria-checked', 'true');
    await user.keyboard('{Home}{Enter}');
    expect(radios[0]).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('button', { name: /^Back$/ })).toBeDisabled();
  });
  it('rejects invalid JSON and activates a validated import directly', async () => {
    const user = userEvent.setup();
    render(<App initialStudy={study} />);
    await user.click(screen.getByRole('button', { name: /Researcher/ }));
    const editor = screen.getByLabelText('Paste or edit study JSON');
    fireEvent.change(editor, { target: { value: '{invalid' } });
    await user.click(screen.getByRole('button', { name: /Validate JSON/ }));
    expect(screen.getByRole('alert')).toHaveTextContent('JSON syntax');
    expect(screen.getByRole('alert')).toHaveTextContent('active configuration has been kept');
    const imported = structuredClone(study);
    imported.title = 'A replacement study';
    imported.scenarios.reverse();
    fireEvent.change(editor, { target: { value: JSON.stringify(imported) } });
    await user.click(screen.getByRole('button', { name: /Validate JSON/ }));
    expect(screen.getByRole('button', { name: /Activate study/ })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: /Activate study/ }));
    expect(screen.getByText(/Study activated/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('A replacement study');
    await user.click(screen.getByRole('button', { name: /Start Study/ }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('A weekend by the coast');
  });
  it('keeps an uploaded and validated study ready to activate after ending the current session', async () => {
    const user = await begin();
    await user.click(screen.getAllByRole('radio')[0]);
    await user.click(screen.getByRole('button', { name: /^Researcher/ }));
    const researcher = within(screen.getByRole('dialog', { name: 'Researcher workspace' }));
    const imported = { ...study, title: 'Uploaded study' };
    const json = JSON.stringify(imported);
    const file = new File([json], 'study.json', { type: 'application/json' });
    // jsdom does not implement Blob.text().
    Object.assign(file, { text: async () => json });
    await user.upload(researcher.getByLabelText('Upload study JSON'), file);
    await researcher.findByDisplayValue(json);
    await user.click(researcher.getByRole('button', { name: 'Validate JSON' }));
    const activate = researcher.getByRole('button', { name: 'Activate study' });
    expect(activate).toBeDisabled();
    await user.click(researcher.getByRole('button', { name: 'End / reset session' }));
    const reset = within(screen.getByRole('dialog', { name: /Ready for/ }));
    expect(reset.getByRole('button', { name: 'Confirm reset' })).toBeEnabled();
    await user.click(reset.getByRole('button', { name: 'Confirm reset' }));
    expect(researcher.getByText('No active session')).toBeVisible();
    expect(activate).toBeEnabled();
    await user.click(activate);
    await user.click(researcher.getByRole('button', { name: 'Close dialog' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Uploaded study');
    expect(screen.getByRole('button', { name: 'Start Study' })).toBeVisible();
  });
  it('renders HTML-like stimulus text literally and never reveals metadata', async () => {
    const content = structuredClone(study);
    content.scenarios[0].checkpoints[0].context = [{ type: 'paragraph', text: '<script>window.stolen=true</script>' }];
    const user = userEvent.setup();
    render(<App initialStudy={content} />);
    await user.click(screen.getByRole('button', { name: /Start Study/ }));
    await user.click(screen.getByRole('button', { name: /Begin scenario/ }));
    expect(screen.getByText('<script>window.stolen=true</script>')).toBeVisible();
    expect(screen.queryByText('Preferred hotel-selection authority')).not.toBeInTheDocument();
    expect(document.querySelectorAll('script')).toHaveLength(0);
  });
});
