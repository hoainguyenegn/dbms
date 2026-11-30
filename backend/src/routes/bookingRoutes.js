import { Router } from 'express';
import { cancel, confirm, detail, history, sendEmail } from '../controllers/bookingController.js';
import { create, detail as reservationDetail, onSaleShowings, release } from '../controllers/reservationController.js';
import { requireAuth, requireCustomer } from '../middlewares/authenticate.js';

const router = Router();

router.get('/showings/on-sale', onSaleShowings);
router.use(requireAuth, requireCustomer);
router.post('/reservations', create);
router.get('/reservations/:reservationId', reservationDetail);
router.post('/reservations/:reservationId/release', release);
router.post('/bookings/confirm', confirm);
router.post('/reservations/:reservationId/confirm', confirm);
router.get('/bookings/my', history);
router.get('/bookings/:bookingCode', detail);
router.post('/bookings/:bookingCode/cancel', cancel);
router.post('/bookings/:bookingCode/send-email', sendEmail);
router.get('/me/bookings', history);
router.get('/me/bookings/:bookingCode', detail);
router.post('/me/bookings/:bookingCode/cancel', cancel);
router.post('/me/bookings/:bookingCode/send-email', sendEmail);

export default router;