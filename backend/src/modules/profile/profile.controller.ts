import {
  Controller,
  Get,
  Patch,
  Delete,
  Post,
  Body,
  UseGuards,
  Query,
} from '@nestjs/common';
import { AuthGuard } from '@/common/guards/auth.guard';
import { OptionalAuthGuard } from '@/common/guards/optional-auth.guard';
import { CurrentUser } from '@/common/decorators/user.decorator';
import { User } from '@/types';
import { SupabaseService } from '@/lib/supabase.service';

@Controller('api')
export class ProfileController {
  constructor(private readonly supabase: SupabaseService) {}

  @Get('profile')
  @UseGuards(AuthGuard)
  async getProfile(@CurrentUser() user: User) {
    // Profile row and subscription row are independent — fetch in parallel.
    const [profileRow, subscriptionRes] = await Promise.all([
      this.supabase.getProfile(user.id),
      this.supabase.admin
        .from('subscriptions')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .single(),
    ]);

    const profile = profileRow ?? {
      id: user.id,
      email: user.email,
      full_name: user.user_metadata?.full_name ?? null,
      phone: null,
      avatar_url: user.user_metadata?.avatar_url ?? null,
      subscribed: false,
      subscription_type: null,
      created_at: user.created_at,
      updated_at: user.updated_at,
    };

    const subscription = subscriptionRes.data;

    return {
      profile,
      subscription: subscription
        ? {
            plan: subscription.plan ?? 'basic',
            plan_label: (subscription.plan ?? 'Basic').replace(/^\w/, (c: string) => c.toUpperCase()),
            billing_interval: subscription.billing_interval ?? 'month',
            status: subscription.status ?? 'incomplete',
            price_id: subscription.paddle_price_id ?? '',
            price_display: '',
          }
        : null,
    };
  }

  @Patch('profile')
  @UseGuards(AuthGuard)
  async updateProfile(@CurrentUser() user: User, @Body() body: Record<string, unknown>) {
    const allowed = ['full_name', 'phone', 'avatar_url'];
    const patch: Record<string, unknown> = {};
    for (const key of allowed) {
      if (body[key] !== undefined) patch[key] = body[key];
    }
    patch.updated_at = new Date().toISOString();
    const ok = await this.supabase.updateProfile(user.id, patch);
    return { ok };
  }

  @Get('conversation-state')
  @UseGuards(OptionalAuthGuard)
  getConversationState(@CurrentUser() user: User | undefined, @Query('state') state?: string) {
    return { state: state ?? '', userId: user?.id ?? null };
  }

  @Post('conversation-state')
  @UseGuards(OptionalAuthGuard)
  postConversationState(@CurrentUser() user: User | undefined, @Body() body: { action?: string; state?: unknown }) {
    return { state: body.action === 'reset' ? {} : body.state ?? {}, cleared: body.action === 'reset', userId: user?.id ?? null };
  }

  @Delete('conversation-state')
  @UseGuards(OptionalAuthGuard)
  deleteConversationState(@CurrentUser() user: User | undefined) {
    return { state: {}, cleared: true, userId: user?.id ?? null };
  }
}
